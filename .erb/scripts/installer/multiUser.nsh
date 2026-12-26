; electron-builder 24.13.3의 multiUser.nsh를 원본 변경 없이 컴파일 때만 보정한다.
!tempfile SDS_MULTI_USER
!system 'node "${PROJECT_DIR}/.erb/scripts/installer/build.js" multiUser "${SDS_MULTI_USER}"' = 0
!include "${SDS_MULTI_USER}"
!delfile "${SDS_MULTI_USER}"
