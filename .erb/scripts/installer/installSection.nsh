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

; 경로 재검사, 교체, Windows 등록과 실패 복구까지 한 번에 처리한다.
!insertmacro sdsRun install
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
