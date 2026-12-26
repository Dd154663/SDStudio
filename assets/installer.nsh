; 이전 버전의 제거 프로그램은 설치 트리 전체를 지울 수 있다. 호출 전에 등록 위치와
; 최종 대상 경로를 모두 확인한다. 검사기는 해당 빌드의 실제 7z 목록을 내장한다.
!ifndef BUILD_UNINSTALLER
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

  !macro customHeader
    Function sdsCheckInstall
      InitPluginsDir
      !tempfile SDS_CHECKER
      !system 'node "${PROJECT_DIR}/.erb/scripts/installer/build.js" "${SDS_PACKAGE}" "${SDS_CHECKER}" ${SDS_ICON}' = 0
      File /oname=$PLUGINSDIR\sds-safety.exe "${SDS_CHECKER}"
      !delfile "${SDS_CHECKER}"
      StrCpy $R8 -1
      ClearErrors
      ExecWait '"$PLUGINSDIR\sds-safety.exe" "$INSTDIR\." "${APP_GUID}" "${SDS_VIEW}" "$installMode"' $R8
      ${If} ${Errors}
      ${OrIf} $R8 != 0
        ${IfNot} ${Silent}
          StrCpy $R8 ""
          StrCpy $R9 ""
          FileOpen $R7 "$PLUGINSDIR\sds-error.txt" r
          ${IfNot} ${Errors}
            FileReadUTF16LE $R7 $R8
            FileReadUTF16LE $R7 $R9
            FileClose $R7
          ${EndIf}
          MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "데이터 보호를 위해 설치를 중단했습니다.$\r$\n$R8$R9$\r$\n$\r$\nInstallation stopped for data safety. Check the previous installation and choose an empty folder for a new install.$\r$\n$INSTDIR"
        ${EndIf}
        SetErrorLevel 3
        Quit
      ${EndIf}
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
!endif
; ─── ① customRemoveFiles — 앱이 설치한 항목만 지운다 ───
; 설치 결과물 최상위: SDStudio.exe, 언인스톨러, uninstallerIcon.ico, *.dll·*.pak·*.bin·*.dat,
; vk_swiftshader_icd.json, LICENSE.electron.txt, LICENSES.chromium.html, resources\, locales\
; (+ 옛 Electron 의 swiftshader\). 그 밖의 파일·폴더(사용자가 둔 것)는 남기고, 폴더가 비었을
; 때만 $INSTDIR 을 지운다. $INSTDIR 에 대한 RMDir /r 은 쓰지 않는다.
!macro _sdsRemoveAppItems FLAG
  Delete ${FLAG} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  Delete ${FLAG} "$INSTDIR\uninstallerIcon.ico"
  Delete ${FLAG} "$INSTDIR\*.dll"
  Delete ${FLAG} "$INSTDIR\*.pak"
  Delete ${FLAG} "$INSTDIR\*.bin"
  Delete ${FLAG} "$INSTDIR\*.dat"
  Delete ${FLAG} "$INSTDIR\vk_swiftshader_icd.json"
  Delete ${FLAG} "$INSTDIR\LICENSE.electron.txt"
  Delete ${FLAG} "$INSTDIR\LICENSES.chromium.html"
  RMDir /r ${FLAG} "$INSTDIR\resources"
  RMDir /r ${FLAG} "$INSTDIR\locales"
  RMDir /r ${FLAG} "$INSTDIR\swiftshader"
!macroend

!macro customRemoveFiles
  ${If} "$INSTDIR" == ""
    Abort "Installation directory is empty."
  ${EndIf}

  ${If} ${isUpdated}
    ; 업데이트 중에는 /REBOOTOK 을 쓰지 않는다 — 잠긴 파일을 재부팅 때 지우도록 예약하면 곧이어
    ; 설치된 "새" 파일이 재부팅 때 지워진다. 남은 핵심 파일이 있으면 실패로 끝내 설치 관리자가
    ; 재시도·실패 안내를 하게 한다(템플릿의 "File is busy, aborting" 과 같은 취지).
    !insertmacro _sdsRemoveAppItems ""
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${OrIf} ${FileExists} "$INSTDIR\resources\app.asar"
      Abort "File is busy, aborting: $INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${EndIf}
  ${Else}
    !insertmacro _sdsRemoveAppItems "/REBOOTOK"
  ${EndIf}

  ; 언인스톨러 자신은 /REBOOTOK 없이 지운다(같은 이름의 새 언인스톨러가 곧 기록될 수 있다).
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  ; 비어 있을 때만 제거된다(재귀 금지) — 사용자가 둔 파일이 있으면 폴더째 남는다.
  RMDir "$INSTDIR"
!macroend
