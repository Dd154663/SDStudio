; electron-builder 24.13.3. 이전 버전의 제거 프로그램은 설치 트리 전체를 지울 수 있다.
; 설치·제거 도구 모두 해당 빌드의 7z 목록을 내장한다. 디스크의 파일 목록을 신뢰하지 않는다.
!ifdef DELETE_APP_DATA_ON_UNINSTALL
  !error "SDStudio projects must be preserved on uninstall"
!endif
; 기본 페이지와 권한 상승은 유지하고, 사용자 경로 계산과 설치 섹션만 대체한다.
!addincludedir "${PROJECT_DIR}/node_modules/app-builder-lib/templates/nsis"
!cd "${PROJECT_DIR}/.erb/scripts/installer"
!ifndef BUILD_UNINSTALLER
  Var sdsRequestedDir
  ; 기본 페이지가 기존 경로에도 앱 이름을 덧붙이므로 새 설치에만 같은 동작을 적용한다.
  !undef allowToChangeInstallationDirectory
!endif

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

; 이전 템플릿은 SDStudio.exe 이름만으로 taskkill /f 를 호출한다. 저장 완료는 앱에 맡긴다.
!macro customCheckAppRunning
  ; 실행 상태 검사는 InstallSafety.RequireClosed에서 교체·제거 직전에 한다.
!macroend

; uninstaller.nsh의 사용자 데이터 삭제 분기보다 먼저 같은 옵션 판정으로 차단한다.
!macro sdsKeepData
  ${GetParameters} $R8
  ClearErrors
  ${GetOptions} $R8 "--delete-app-data" $R7
  ${IfNot} ${Errors}
  ${OrIf} ${isDeleteAppData}
    MessageBox MB_OK|MB_ICONSTOP "프로젝트 보호를 위해 데이터 삭제 옵션을 사용할 수 없습니다.$\r$\nRemove the data deletion option and try again." /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
  ClearErrors
!macroend

!macro sdsRun ACTION
  InitPluginsDir
  !ifndef SDS_EMBEDDED
    !define SDS_EMBEDDED
    !tempfile SDS_CHECKER
    !system 'node "${PROJECT_DIR}/.erb/scripts/installer/build.js" "${SDS_PACKAGE}" "${SDS_CHECKER}" ${SDS_ICON}' = 0
    File /oname=$PLUGINSDIR\sds-safety.exe "${SDS_CHECKER}"
    !delfile "${SDS_CHECKER}"
  !endif
  StrCpy $R8 -1
  ClearErrors
  !if "${ACTION}" == "install"
    StrCpy $R5 ""
    StrCpy $R6 ""
    !ifdef MENU_FILENAME
      StrCpy $R5 "${MENU_FILENAME}"
    !endif
    !ifdef COMPANY_NAME
      StrCpy $R6 "${COMPANY_NAME}"
    !endif
    ExecWait '"$PLUGINSDIR\sds-safety.exe" "$INSTDIR\." "${APP_GUID}" "${SDS_VIEW}" "$installMode" install "${SHORTCUT_NAME}" "$R5" "${UNINSTALL_DISPLAY_NAME}" "${VERSION}" "${SDS_ICON}" "${ESTIMATED_SIZE}" "$R6"' $R8
  !else
    ExecWait '"$PLUGINSDIR\sds-safety.exe" "$INSTDIR\." "${APP_GUID}" "${SDS_VIEW}" "$installMode" ${ACTION}' $R8
  !endif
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
  ; NSIS가 읽은 /D 원문을 보존한다. multiUser의 재파싱은 공백 뒤를 잘라낼 수 있다.
  !macro preInit
    StrCpy $sdsRequestedDir "$INSTDIR"
  !macroend

  !macro customInit
    !insertmacro sdsKeepData
    ${If} ${Silent}
      Call sdsCheckInstall
    ${EndIf}
  !macroend

  !macro customPageAfterChangeDir
    !include StrContains.nsh
    Function sdsDirectoryPre
      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $0 != ""
      ${OrIf} ${isUpdated}
        Abort
      ${EndIf}
    FunctionEnd
    !define MUI_PAGE_CUSTOMFUNCTION_PRE sdsDirectoryPre
    !insertmacro MUI_PAGE_DIRECTORY
    Function sdsInstFilesPre
      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ReadRegStr $1 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
      ${If} $0 == ""
      ${AndIf} $1 == ""
        ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
        ${If} $0 == ""
          StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
        ${EndIf}
      ${EndIf}
    FunctionEnd
    !define MUI_PAGE_CUSTOMFUNCTION_PRE sdsInstFilesPre
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW sdsCheckInstall
  !macroend
!else
  !macro customUnInit
    !insertmacro sdsKeepData
  !macroend

  !macro customRemoveFiles
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    !insertmacro sdsRun remove
    RMDir "$INSTDIR"
  !macroend
!endif
