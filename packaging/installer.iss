#define DeskAppId "{{45F21EEB-FA7B-44A3-8255-89C62AC0567F}"

[Setup]
AppId={#DeskAppId}
AppName=Freelance Desk
AppVersion=1.2.9
#ifdef UpdateOnly
AppVerName=Freelance Desk 1.2.9 - Cập nhật
DefaultDirName={code:UpdateDirectory}
DisableDirPage=yes
DisableProgramGroupPage=yes
UsePreviousAppDir=no
OutputBaseFilename=FreelanceDesk-Cap-Nhat
#else
DefaultDirName={localappdata}\Programs\FreelanceDesk
OutputBaseFilename=FreelanceDesk-Setup
#endif
DefaultGroupName=Freelance Desk
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\dist\installer
SetupIconFile=..\public\desktop.ico
UninstallDisplayIcon={app}\FreelanceDesk.exe
Compression=lzma2
SolidCompression=yes
CloseApplications=yes
RestartApplications=no
WizardStyle=modern

[Files]
Source: "..\dist\FreelanceDesk\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\repair-webview2-windows.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\repair-webview2-windows.bat"; DestDir: "{app}"; Flags: ignoreversion

#ifndef UpdateOnly
[Icons]
Name: "{group}\Freelance Desk"; Filename: "{app}\FreelanceDesk.exe"
Name: "{userdesktop}\Freelance Desk"; Filename: "{app}\FreelanceDesk.exe"
Name: "{group}\Chan doan Freelance Desk"; Filename: "{app}\FreelanceDesk.exe"; Parameters: "--diagnose"

Name: "{group}\Dừng dịch vụ Freelance Desk"; Filename: "{app}\FreelanceDesk.exe"; Parameters: "--stop-server"

#endif

[Run]
Filename: "{app}\FreelanceDesk.exe"; Description: "Mo Freelance Desk"; Flags: nowait postinstall skipifsilent

; No AppData deletion: SQLite, settings, Gmail tokens and WebView profile survive uninstall.

#ifdef UpdateOnly
[Code]
const
  UninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{45F21EEB-FA7B-44A3-8255-89C62AC0567F}_is1';
  MissingInstall = 'Không tìm thấy bản Freelance Desk đã cài cho tài khoản Windows này.';

function UpdateDirectory(Param: String): String;
begin
  Result := '';
  if RegQueryStringValue(HKCU, UninstallKey, 'InstallLocation', Result) then
    Result := RemoveBackslashUnlessRoot(Result);
end;

function HasInstalledFiles(Directory: String): Boolean;
begin
  Result := (Directory <> '') and
    FileExists(AddBackslash(Directory) + 'FreelanceDesk.exe') and
    FileExists(AddBackslash(Directory) + '_internal\public\index.html');
end;

function InitializeSetup(): Boolean;
begin
  Result := HasInstalledFiles(UpdateDirectory(''));
  if not Result then
  begin
    Log(MissingInstall);
    if not WizardSilent then
      MsgBox(MissingInstall, mbError, MB_OK);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  InstalledDir: String;
begin
  InstalledDir := UpdateDirectory('');
  Result := '';
  if not HasInstalledFiles(InstalledDir) then
    Result := MissingInstall
  else if CompareText(RemoveBackslashUnlessRoot(ExpandConstant('{app}')), InstalledDir) <> 0 then
    Result := 'Chỉ có thể cập nhật trong thư mục Freelance Desk hiện tại.';
end;
#endif
