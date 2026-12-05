; Jaygo AU — 自定义 NSIS 片段
; 1. customInit: 仅终止主程序与 ffmpeg（不用 /T，防止误杀由主程序拉起的更新安装包进程树）
;    仅在全新安装（非 --updated）且未显式传入 /D= 时默认安装到 D:\JaygoAU，更新时保留用户既有安装路径
!macro customInit
  nsExec::Exec 'taskkill /F /IM "Jaygo AU.exe"'
  nsExec::Exec 'taskkill /F /IM "ffmpeg.exe"'
  Sleep 300
  ${ifNot} ${isUpdated}
    !insertmacro GetDParameter $R0
    ${if} $R0 == ""
      StrCpy $INSTDIR "D:\JaygoAU"
    ${endif}
  ${elseif} $INSTDIR == ""
    StrCpy $INSTDIR "D:\JaygoAU"
  ${endif}
!macroend

; 2. 覆盖卸载清理逻辑，彻底规避 electron-builder 默认 un.atomicRMDir 重命名锁死 abort (Error 2) 的已知缺陷
!macro customRemoveFiles
  DetailPrint "正在安全清理旧版程序文件..."
  RMDir /r /REBOOTOK $INSTDIR
!macroend

; 3. 卸载初始化阶段强制终止可能残存的旧进程（不用 /T，避免误伤父级安装器）
!macro customUnInit
  nsExec::Exec 'taskkill /F /IM "Jaygo AU.exe"'
  nsExec::Exec 'taskkill /F /IM "ffmpeg.exe"'
  Sleep 300
!macroend

!macro customInstall
  ; 强制刷新桌面图标缓存与外壳通知（避免 32 位 NSIS 在 SysWOW64 下因缺少 ie4uinit.exe 置位错误标志）
  System::Call 'shell32.dll::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
  ClearErrors
  ${if} ${FileExists} "$SYSDIR\ie4uinit.exe"
    ExecWait '"$SYSDIR\ie4uinit.exe" -show'
  ${endif}
  ClearErrors

  ; 静默更新与强制自启双轨保障（oneClick=false 时 electron-builder 默认仅靠 Explorer COM 执行 .lnk 快捷方式，部分 Windows 环境会静默失败）：
  ; 1) 优先通过 StdUtils::ExecShellAsUser 直接拉起安装目录 EXE 本体（绕开 .lnk 快捷方式无响应与提权传递问题）；
  ; 2) 若 Explorer COM 返回非 ok（如 Shell 刷新期间或策略受限），立即兜底直接 Exec 拉起 EXE；
  ; 3) 清空 $launchLink 防止随后的 installSection doStartApp 再次重复拉起。
  !ifndef BUILD_UNINSTALLER
    ${if} ${Silent}
      ${if} ${isForceRun}
      ${orIf} ${isUpdated}
        HideWindow
        ${if} ${isUpdated}
          StrCpy $R1 "--updated"
        ${else}
          StrCpy $R1 ""
        ${endif}
        ${StdUtils.ExecShellAsUser} $R0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "open" "$R1"
        ${if} $R0 != "ok"
          Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" $R1'
        ${endif}
        StrCpy $launchLink ""
      ${endif}
    ${endif}
  !endif
!macroend
