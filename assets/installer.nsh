; electron-builder 24.13.3. 이전 버전의 제거 프로그램은 설치 트리 전체를 지울 수 있다.
; 설치·제거 도구 모두 해당 빌드의 7z 목록을 내장한다. 디스크의 파일 목록을 신뢰하지 않는다.
!ifdef APP_64
  !define SDS_PACKAGE "${APP_64}"
  !define SDS_VIEW 64
!else ifdef APP_ARM64
  !define SDS_PACKAGE "${APP_ARM64}"
  !define SDS_VIEW 64
!else
  !define SDS_PACKAGE "${APP_32}"
  !define SDS_VIEW 32
!endif
!ifdef UNINSTALLER_ICON
  !define SDS_ICON "icon"
!else
  !define SDS_ICON "none"
!endif

!macro sdsRun ACTION
  InitPluginsDir
  !tempfile SDS_CHECKER
  !system 'node "${PROJECT_DIR}/.erb/scripts/installer/build.js" "${SDS_PACKAGE}" "${SDS_CHECKER}" ${SDS_ICON}' = 0
  File /oname=$PLUGINSDIR\sds-safety.exe "${SDS_CHECKER}"
  !delfile "${SDS_CHECKER}"
  StrCpy $R8 -1
  ClearErrors
  ExecWait '"$PLUGINSDIR\sds-safety.exe" "$INSTDIR\." "${APP_GUID}" "${SDS_VIEW}" "$installMode" ${ACTION}' $R8
  ${If} ${Errors}
  ${OrIf} $R8 != 0
    ${IfNot} ${Silent}
      StrCpy $R8 ""
      StrCpy $R9 ""
      ClearErrors
      FileOpen $R7 "$PLUGINSDIR\sds-error.txt" r
      ${IfNot} ${Errors}
        FileReadUTF16LE $R7 $R8
        FileReadUTF16LE $R7 $R9
        FileClose $R7
      ${EndIf}
      MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "데이터 보호를 위해 작업을 중단했습니다.$\r$\n$R8$R9$\r$\n$\r$\nOperation stopped for data safety. Check the installation folder.$\r$\n$INSTDIR"
    ${EndIf}
    SetErrorLevel 3
    Quit
  ${EndIf}
!macroend

!ifndef BUILD_UNINSTALLER
  !macro customHeader
    Function sdsCheckInstall
      !insertmacro sdsRun check
    FunctionEnd
  !macroend

  !macro customInit
    ${If} ${Silent}
      Call sdsCheckInstall
    ${EndIf}
  !macroend

  ; GUI에서는 instFilesPre가 폴더 이름을 확정한 뒤, uninstallOldVersion 전에 검사.
  !macro customPageAfterChangeDir
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW sdsCheckInstall
  !macroend
!else
  !macro customRemoveFiles
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    !insertmacro sdsRun remove
    ; 사용자가 남긴 항목이 있으면 폴더도 남긴다. 재귀·재부팅 예약 삭제 금지.
    RMDir "$INSTDIR"
  !macroend
!endif
