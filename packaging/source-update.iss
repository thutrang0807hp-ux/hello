[Setup]
AppId=FreelanceDesk-Source-Update
AppName=Freelance Desk
AppVersion=1.3.0
AppVerName=Freelance Desk 1.3.0 - Cập nhật thư mục hiện có
DefaultDirName={code:DetectedDirectory}
UsePreviousAppDir=no
DisableDirPage=yes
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

[Messages]
SetupWindowTitle=Cập nhật Freelance Desk
ButtonInstall=&Cập nhật
ButtonFinish=&Hoàn tất
ButtonCancel=Hủy
WizardReady=Sẵn sàng cập nhật
ReadyLabel1=Đã tìm thấy bản Freelance Desk trên máy.
ReadyLabel2a=Bấm Cập nhật để áp dụng vào bản hiện tại.
ReadyLabel2b=Bấm Cập nhật để áp dụng vào bản hiện tại.
ReadyMemoDir=Thư mục ứng dụng hiện tại:
InstallingLabel=Đang cập nhật Freelance Desk.
FinishedHeadingLabel=Đã cập nhật Freelance Desk
FinishedLabelNoIcons=Mở lại Freelance Desk bằng lối tắt bạn vẫn dùng.

[Code]
var
  TargetDirectory: String;
  MultipleTargets: Boolean;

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

procedure UseIfExisting(Directory: String);
begin
  Directory := RemoveBackslashUnlessRoot(Directory);
  if (Directory = '') or not ExistingSource(Directory) then
    Exit;
  if TargetDirectory = '' then
    TargetDirectory := Directory
  else if CompareText(TargetDirectory, Directory) <> 0 then
    MultipleTargets := True;
end;

procedure SearchShortcuts(Directory: String; Shell: Variant);
var
  FindRec: TFindRec;
  Link: Variant;
  Target, Launcher: String;
begin
  Directory := AddBackslash(Directory);
  if not FindFirst(Directory + '*Freelance*Desk*.lnk', FindRec) then
    Exit;
  try
    repeat
      try
        Link := Shell.CreateShortcut(Directory + FindRec.Name);
        Target := Link.TargetPath;
        Launcher := Lowercase(ExtractFileName(Target));
        if (Launcher = 'freelancedesk.exe') or (Launcher = 'start-windows.bat') or
           (Launcher = 'open-desktop-windows.vbs') then
          UseIfExisting(ExtractFileDir(Target));
      except
        Log('Could not read one Freelance Desk shortcut.');
      end;
    until not FindNext(FindRec);
  finally
    FindClose(FindRec);
  end;
end;

function InitializeSetup(): Boolean;
var
  Shell: Variant;
  Reason: String;
begin
  try
    Shell := CreateOleObject('WScript.Shell');
    SearchShortcuts(ExpandConstant('{userdesktop}'), Shell);
    SearchShortcuts(ExpandConstant('{commondesktop}'), Shell);
    SearchShortcuts(ExpandConstant('{userprograms}'), Shell);
    SearchShortcuts(ExpandConstant('{commonprograms}'), Shell);
    SearchShortcuts(ExpandConstant('{userprograms}\Freelance Desk'), Shell);
    SearchShortcuts(ExpandConstant('{commonprograms}\Freelance Desk'), Shell);
  except
    Log('Windows shortcut lookup unavailable.');
  end;
  if TargetDirectory = '' then
  begin
    UseIfExisting(ExpandConstant('{localappdata}\Programs\FreelanceDesk'));
    UseIfExisting(ExpandConstant('{localappdata}\Programs\Freelance Desk'));
    UseIfExisting(ExpandConstant('{localappdata}\FreelanceDesk'));
    UseIfExisting(ExpandConstant('{localappdata}\FreelanceDesk\app'));
  end;
  Result := (TargetDirectory <> '') and not MultipleTargets;
  if not Result then
  begin
    if MultipleTargets then
      Reason := 'Windows có lối tắt tới nhiều bản Freelance Desk. Chưa thể xác định bản đang dùng.'
    else
      Reason := 'Không tìm thấy Freelance Desk qua lối tắt Windows hoặc vị trí cài mặc định.';
    Log(Reason);
    if not WizardSilent then
      MsgBox(Reason, mbError, MB_OK);
  end;
end;

function DetectedDirectory(Param: String): String;
begin
  Result := TargetDirectory;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not ExistingSource(TargetDirectory) or
    (CompareText(RemoveBackslashUnlessRoot(ExpandConstant('{app}')), TargetDirectory) <> 0) then
    Result := 'Chỉ có thể cập nhật trong thư mục Freelance Desk đã nhận diện.';
end;
