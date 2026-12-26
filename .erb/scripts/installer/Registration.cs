using System;
using System.Collections.Generic;
using System.IO;
using Microsoft.Win32;

// electron-builder 24.13.3의 registryAddInstallInfo와 같은 값만 다룬다.
// 폴더 교체와 한 프로세스에서 처리해 복구 정보를 디스크에서 다시 읽지 않는다.
internal static class Registration
{
    internal const string AppKey = @"Software\";
    internal const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\";

    static void Write(RegistryKey root, string path, Dictionary<string, object> values, Stack<Action> undo)
    {
        bool fresh;
        using (var existing = root.OpenSubKey(path)) fresh = existing == null;
        using (var key = root.CreateSubKey(path))
        {
            if (fresh) undo.Push(() =>
            {
                using (var current = root.OpenSubKey(path))
                    if (current == null || current.ValueCount != 0 || current.SubKeyCount != 0) return;
                root.DeleteSubKey(path, false);
            });

            foreach (var pair in values)
            {
                string name = pair.Key;
                var before = key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
                if (Object.Equals(before, pair.Value)) continue;
                var kind = before == null ? RegistryValueKind.Unknown : key.GetValueKind(name);
                key.SetValue(name, pair.Value);
                undo.Push(() =>
                {
                    using (var current = root.OpenSubKey(path, true))
                    {
                        if (before == null) current.DeleteValue(name, false);
                        else current.SetValue(name, before, kind);
                    }
                });
            }
        }
        using (var check = root.OpenSubKey(path))
            foreach (var pair in values)
                if (!Object.Equals(check.GetValue(pair.Key, null, RegistryValueOptions.DoNotExpandEnvironmentNames), pair.Value))
                    throw new IOException("Windows 등록 값 확인 실패: " + pair.Key);
    }

    internal static void Apply(string target, string uninstaller, string guid, RegistryView view, bool all, string[] args)
    {
        // assets/installer.nsh의 install 호출에서만 전달하는 빌드 정보.
        var app = new Dictionary<string, object> {
            { "InstallLocation", target }, { "KeepShortcuts", "true" }, { "ShortcutName", args[5] }
        };
        if (args[6] != "") app.Add("MenuDirectory", args[6]);
        string command = "\"" + Path.Combine(target, uninstaller) + "\" " + (all ? "/allusers" : "/currentuser");
        var uninstall = new Dictionary<string, object> {
            { "DisplayName", args[7] }, { "DisplayVersion", args[8] },
            { "DisplayIcon", Path.Combine(target, args[9] == "icon" ? "uninstallerIcon.ico" : "SDStudio.exe,0") },
            { "UninstallString", command }, { "QuietUninstallString", command + " /S" },
            { "NoModify", 1 }, { "NoRepair", 1 }, { "EstimatedSize", Int32.Parse(args[10]) }
        };
        if (args[11] != "") uninstall.Add("Publisher", args[11]);

        using (var root = RegistryKey.OpenBaseKey(all ? RegistryHive.LocalMachine : RegistryHive.CurrentUser, view))
        {
            var undo = new Stack<Action>();
            try
            {
                Write(root, AppKey + guid, app, undo);
                Write(root, UninstallKey + guid, uninstall, undo);
            }
            catch (Exception ex)
            {
                bool failed = false;
                while (undo.Count > 0)
                {
                    try { undo.Pop()(); }
                    catch (Exception) { failed = true; }
                }
                throw new IOException(failed
                    ? "Windows 등록 실패 후 일부 등록 정보를 복구하지 못했습니다.\r\n" + target
                    : "Windows에 등록하지 못했습니다. 권한을 확인해 주세요.\r\n" + ex.Message, ex);
            }
        }
    }
}
