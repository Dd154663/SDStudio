; electron-builder 기본 설치 섹션의 선삭제와 덮어쓰기를 대체한다.
!include installer.nsh
!insertmacro setLinkVars
StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
InitPluginsDir
SetOutPath "$PLUGINSDIR\new"
Var /GLOBAL packageArch
!insertmacro identify_package
!insertmacro compute_files_for_current_arch
Nsis7z::Extract "$PLUGINSDIR\app-$packageArch.7z"
!ifdef UNINSTALLER_ICON
  File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
!endif
File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"
SetOutPath "$PLUGINSDIR"

; 권한 상승, 압축 해제 중 바뀐 상태까지 확인한다.
!insertmacro sdsRun install
ClearErrors
!insertmacro registryAddInstallInfo
${If} ${Errors}
  MessageBox MB_OK|MB_ICONSTOP "프로그램 파일은 설치했지만 Windows에 등록하지 못했습니다. 설치 폴더의 권한을 확인해 주세요.$\r$\n$INSTDIR" /SD IDOK
  SetErrorLevel 3
  Quit
${EndIf}
Var /GLOBAL keepShortcuts
StrCpy $keepShortcuts "false"
${If} ${isUpdated}
  StrCpy $keepShortcuts "true"
${EndIf}
!insertmacro addStartMenuLink $keepShortcuts
!insertmacro addDesktopLink $keepShortcuts
StrCpy $launchLink "$appExe"
${If} ${isForceRun}
${AndIf} ${Silent}
  !insertmacro StartApp
${EndIf}
