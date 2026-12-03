[Setup]
AppId=FreelanceDesk-Source-Update
AppName=Freelance Desk
AppVersion=1.2.3
AppVerName=Freelance Desk 1.2.3 - Cập nhật thư mục hiện có
DefaultDirName={code:SuggestedDirectory}
UsePreviousAppDir=no
DisableDirPage=no
AppendDefaultDirName=no
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\dist\installer
OutputBaseFilename=FreelanceDesk-Cap-Nhat-Ban-Cu
SetupIconFile=..\public\desktop.ico
Compression=lzma2
SolidCompression=yes
CloseApplications=yes
RestartApplications=no
Uninstallable=no

[Files]
Source: "..\dist\source-update\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Code]
function ExistingSource(Directory: String): Boolean;
begin
  Directory := AddBackslash(Directory);
  Result := FileExists(Directory + 'server.py') and
    FileExists(Directory + 'data_store.py') and
    FileExists(Directory + 'public\index.html') and
    FileExists(Directory + 'public\app.js') and
    (FileExists(Directory + 'FreelanceDesk.exe') or FileExists(Directory + 'start-windows.bat')) and
    not FileExists(Directory + '_internal\public\index.html');
end;

function SuggestedDirectory(Param: String): String;
begin
  Result := ExpandConstant('{localappdata}\Programs\FreelanceDesk');
  if not ExistingSource(Result) and ExistingSource(ExpandConstant('{localappdata}\FreelanceDesk')) then
    Result := ExpandConstant('{localappdata}\FreelanceDesk');
end;

function WrongDirectoryMessage(): String;
begin
  Result := 'Hãy chọn thư mục Freelance Desk đang dùng, chứa server.py và thư mục public.';
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = wpSelectDir) and not ExistingSource(WizardDirValue) then
  begin
    Result := False;
    if not WizardSilent then
      MsgBox(WrongDirectoryMessage(), mbError, MB_OK);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not ExistingSource(ExpandConstant('{app}')) then
    Result := WrongDirectoryMessage();
end;
