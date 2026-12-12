"""Local English-to-Vietnamese inference for Telegram notifications."""
import json
from pathlib import Path
import re
import sys
from textwrap import wrap


LIST_PREFIX = re.compile(r'^(\s*(?:(?:\d{1,3}[.)]|[-*•–])\s+)?)(.*)$')
MAX_DECODING_LENGTH = 160


def repeated_words(text):
    words = re.findall(r'\w+', text.casefold())
    for width in (1, 2, 3):
        for start in range(len(words) - width * 4 + 1):
            fragment = words[start:start + width]
            if words[start:start + width * 4] == fragment * 4:
                return True
    return False


def translate(messages):
    import ctranslate2
    import sentencepiece

    model = Path(__file__).resolve().parent / 'quickmt-en-vi-v1'
    source = sentencepiece.SentencePieceProcessor(model_file=str(model / 'src.spm.model'))
    target = sentencepiece.SentencePieceProcessor(model_file=str(model / 'tgt.spm.model'))
    engine = ctranslate2.Translator(str(model), device='cpu', compute_type='int8', intra_threads=2)
    groups = []
    for text in messages:
        lines = []
        for line in text.split('\n'):
            prefix, body = LIST_PREFIX.fullmatch(line.rstrip('\r')).groups()
            chunks = [part for sentence in re.split(r'(?<=[.!?])\s+', body.strip())
                      for part in wrap(sentence, width=300)]
            lines.append((prefix, chunks))
        groups.append(lines)
    tokens = [source.encode(chunk, out_type=str)
              for lines in groups for _, chunks in lines for chunk in chunks]
    translated = iter(engine.translate_batch(
        tokens, beam_size=1, no_repeat_ngram_size=3,
        max_decoding_length=MAX_DECODING_LENGTH,
    )) if tokens else iter(())
    result = []
    for lines in groups:
        output = []
        for prefix, chunks in lines:
            pieces = []
            for original in chunks:
                hypothesis = next(translated).hypotheses[0]
                translated_text = target.decode(hypothesis).strip()
                if (not translated_text or len(hypothesis) >= MAX_DECODING_LENGTH
                        or repeated_words(translated_text)):
                    translated_text = '[Gốc] ' + original
                pieces.append(translated_text)
            output.append(prefix + ' '.join(pieces))
        result.append('\n'.join(output))
    return result


if __name__ == '__main__':
    payload = json.loads(sys.stdin.buffer.read())
    sys.stdout.buffer.write(json.dumps(translate(payload), ensure_ascii=False).encode('utf-8'))
