using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using Microsoft.Win32;

// Windows 설치본에만 내장. .NET Framework 4 기본 컴파일러(C# 5)로 빌드한다.
internal static class InstallSafety
{
    const string Uninstaller = "Uninstall SDStudio.exe";
    const string Disabled = Uninstaller + ".disabled";
    static readonly StringComparer Names = StringComparer.OrdinalIgnoreCase;
    // 0 이상은 압축 전 크기, -1은 디렉터리, -2는 NSIS가 따로 쓰는 파일.
    static readonly Dictionary<string, long> Package = new Dictionary<string, long>(StringComparer.Ordinal);

    static void LoadPackage()
    {
        using (var input = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("files")))
        {
            string line;
            while ((line = input.ReadLine()) != null)
            {
                int tab = line.IndexOf('\t');
                Package.Add(line.Substring(tab + 1), Int64.Parse(line.Substring(0, tab)));
            }
        }
    }

    static void Stop(string reason, string path)
    {
        throw new InvalidDataException(reason + "\r\n" + path);
    }

    // Exists는 권한 오류도 false로 돌려준다. 없는 항목만 구별하고 나머지 오류는 설치를 막는다.
    static FileAttributes? Attributes(string path)
    {
        try { return File.GetAttributes(path); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    static bool Has(string root, string name)
    {
        return Attributes(Path.Combine(root, name)).HasValue;
    }

    static void CheckDataParent(string path, string child)
    {
        // 상위의 projects, config.json 하나만으로 무관한 형제 폴더까지 막지 않는다.
        int count = 0;
        foreach (var name in new[] { "workspace", "projects", "outs", "inpaints", "vibes", "references" })
            if (Has(path, name)) ++count;
        if (Has(path, "storage_version.json") || Has(path, "inpaint_orgs") ||
            Has(path, "inpaint_masks") || count >= 2 ||
            ((count > 0 || Names.Equals(Path.GetFileName(path), "SDStudio")) && Has(path, "config.json")) ||
            ((Names.Equals(child, "workspace") || Names.Equals(child, "outs") ||
              Names.Equals(child, "inpaints")) && Has(path, child)))
            Stop("SDStudio 데이터 폴더 안에는 설치할 수 없습니다.", path);
    }

    // 드라이브 루트부터 내려가며 연결 폴더를 따라가기 전에 중단한다.
    static string CheckPath(string raw)
    {
        if (raw.Length < 4 || raw[1] != ':' || raw[2] != '\\' || raw.IndexOf(':', 2) >= 0)
            Stop("로컬 드라이브의 전용 폴더를 선택하세요.", raw);
        var root = Path.GetFullPath(raw).TrimEnd('\\');
        if (root.Length < 4 || new DriveInfo(root).DriveType == DriveType.Network)
            Stop("로컬 드라이브의 전용 폴더를 선택하세요.", raw);
        var current = Path.GetPathRoot(root);
        foreach (var part in root.Substring(current.Length).Split('\\'))
        {
            CheckDataParent(current, part);
            current = Path.Combine(current, part);
            var attr = Attributes(current);
            if (!attr.HasValue) break;
            if ((attr.Value & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != FileAttributes.Directory)
                Stop("연결 폴더나 파일을 설치 경로로 사용할 수 없습니다.", current);
        }
        return root;
    }

    // 구버전 제거 전에는 모르는 항목 하나라도 있으면 중단한다. 이 버전의 직접 제거는
    // 모르는 항목에 들어가지 않고, 검사를 모두 마친 다음 목록에 있는 항목만 처리한다.
    static void Inspect(string root, string relative, List<string> owned)
    {
        foreach (var item in Directory.EnumerateFileSystemEntries(Path.Combine(root, relative)))
        {
            var name = Path.Combine(relative, Path.GetFileName(item));
            var attr = File.GetAttributes(item);
            long size;
            if (!Package.TryGetValue(name, out size))
            {
                if (owned != null) continue;
                Stop("기존 설치 폴더에 확인할 수 없는 항목이 있습니다. 백업 후 설치 폴더 밖으로 옮겨 주세요.", item);
            }
            bool directory = size == -1;
            if ((attr & FileAttributes.ReparsePoint) != 0 || directory != ((attr & FileAttributes.Directory) != 0))
                Stop("설치 항목이 연결 경로이거나 종류가 변경되었습니다.", item);
            if (directory) Inspect(root, name, owned);
            if (owned != null) owned.Add(name);
        }
    }

    static string Previous(RegistryHive hive, RegistryView view, string guid, string remove = null)
    {
        using (var key = RegistryKey.OpenBaseKey(hive, view))
        using (var app = key.OpenSubKey(@"Software\" + guid))
        using (var uninstall = key.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + guid))
        {
            if (app == null && uninstall == null) return null;
            var location = app == null ? null : app.GetValue("InstallLocation") as string;
            var command = uninstall == null ? null : uninstall.GetValue("UninstallString") as string;
            return CheckPrevious(location, command, remove);
        }
    }

    static string CheckPrevious(string location, string command, string remove)
    {
        if (String.IsNullOrEmpty(location) || String.IsNullOrEmpty(command) ||
            !command.StartsWith("\"" + Path.Combine(location, Uninstaller) + "\"", StringComparison.OrdinalIgnoreCase))
            Stop("이전 설치 위치와 제거 프로그램의 등록 정보가 일치하지 않습니다.", location);
        var root = CheckPath(location);
        if (remove != null && !Names.Equals(root, remove))
            Stop("제거 대상이 등록된 설치 위치와 다릅니다.", remove);
        var owned = remove == null ? null : new List<string>();
        Inspect(root, "", owned);
        // 제거 도중 파일 잠금이 풀리지 않았다면 일부 파일이 이미 없을 수 있다.
        if ((owned != null && !owned.Contains(Uninstaller)) || !File.Exists(Path.Combine(root, Uninstaller)) ||
            (remove == null && (!File.Exists(Path.Combine(root, "SDStudio.exe")) ||
                                !File.Exists(Path.Combine(root, @"resources\app.asar")))))
            Stop("이전 설치 파일을 확인할 수 없습니다.", root);
        if (owned != null) RemoveFiles(root, owned);
        return root;
    }

    static void RemoveFiles(string root, List<string> owned)
    {
        // 하위 항목부터 처리한다. 다른 파일이 남아 있는 폴더는 그대로 둔다.
        // 도중 실패 시 재시도가 가능하도록 실행 파일과 제거 프로그램은 마지막에 지운다.
        foreach (var name in owned)
        {
            var path = Path.Combine(root, name);
            if (Package[name] == -1)
            {
                using (var entries = Directory.EnumerateFileSystemEntries(path).GetEnumerator())
                    if (entries.MoveNext()) continue;
                Directory.Delete(path, false);
            }
            else if (name != Uninstaller && name != "SDStudio.exe")
                File.Delete(path);
        }
        if (owned.Contains("SDStudio.exe")) File.Delete(Path.Combine(root, "SDStudio.exe"));
        if (owned.Contains(Uninstaller)) File.Delete(Path.Combine(root, Uninstaller));
    }

    static string CheckInstall(string raw, string guid, RegistryView view, bool all)
    {
        var target = CheckPath(raw);
        var user = Previous(RegistryHive.CurrentUser, view, guid);
        var machine = Previous(RegistryHive.LocalMachine, view, guid);
        var previous = all ? machine : user;
        var other = all ? user : machine;
        // 구 제거 프로그램은 자신이 놓인 폴더가 아닌 현재 등록된 경로를 지울 수 있다.
        if (other != null && (previous == null || Names.Equals(target, other)))
            Stop("이미 설치된 사용자 범위를 선택해 주세요. 설치 범위를 바꿀 수 없습니다.", other);
        if (previous != null)
        {
            if (!Names.Equals(target, previous))
                Stop("업데이트는 기존 설치 위치에서만 가능합니다.", previous);
            return previous;
        }
        if (Attributes(target).HasValue)
            foreach (var item in Directory.EnumerateFileSystemEntries(target))
                Stop("새 설치에는 빈 폴더를 선택하세요. 기존 파일은 변경하지 않았습니다.", target);
        return null;
    }

    static void RequireClosed()
    {
        if (Process.GetProcessesByName("SDStudio").Length != 0)
            Stop("작업을 저장하고 SDStudio를 완전히 종료한 뒤 다시 시도해 주세요.", "");
    }

    static void Cleanup(string path, bool disabled = false)
    {
        if (path == null) return;
        try
        {
            CheckPath(path);
            if (disabled) File.Delete(Path.Combine(path, Disabled));
            var files = new List<string>();
            Inspect(path, "", files);
            RemoveFiles(path, files);
            Directory.Delete(path, false);
        }
        catch (IOException) { } // 교체 성공 뒤 잠긴 파일이나 새 항목이 있으면 보존한다.
        catch (UnauthorizedAccessException) { }
    }

    // 같은 볼륨에서 완성된 폴더를 교체한다. 기존 폴더 이름을 바꾼 뒤 실패하면 원상 복구한다.
    static void Swap(string target, string staged, string previous)
    {
        if (previous == null)
        {
            if (Directory.Exists(target)) Directory.Delete(target, false);
            Directory.Move(staged, target);
            return;
        }
        var backup = Path.Combine(Path.GetDirectoryName(target), "SDStudio-old-" + Guid.NewGuid());
        // 정리 실패로 이전 폴더가 남아도 구버전 제거 프로그램을 직접 실행할 수 없게 한다.
        File.Move(Path.Combine(target, Uninstaller), Path.Combine(target, Disabled));
        var moved = false;
        try
        {
            Directory.Move(target, backup);
            moved = true;
            Directory.Move(staged, target);
        }
        catch
        {
            try
            {
                if (moved) Directory.Move(backup, target);
                moved = false;
                File.Move(Path.Combine(target, Disabled), Path.Combine(target, Uninstaller));
            }
            catch (Exception) { Stop("이전 설치본을 아래 폴더에 보존했습니다.", moved ? backup : target); }
            throw;
        }
        Cleanup(backup, true);
    }

    static void Install(string raw, string guid, RegistryView view, bool all)
    {
        string target = CheckPath(raw);
        string source = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "new");
        string staged = Path.Combine(Path.GetDirectoryName(target), "SDStudio-new-" + Guid.NewGuid());
        CheckInstall(target, guid, view, all);
        Inspect(source, "", null);
        Directory.CreateDirectory(staged);
        try
        {
            foreach (var entry in Package)
            {
                var output = Path.Combine(staged, entry.Key);
                if (entry.Value == -1) Directory.CreateDirectory(output);
                else
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(output));
                    File.Copy(Path.Combine(source, entry.Key), output, false);
                    long actual = new FileInfo(output).Length;
                    if (entry.Value == -2 ? actual == 0 : actual != entry.Value)
                        Stop("설치 파일이 완전하지 않습니다. 설치본을 다시 받아 주세요.", entry.Key);
                }
            }
            var previous = CheckInstall(target, guid, view, all);
            RequireClosed();
            Swap(target, staged, previous);
        }
        catch
        {
            Cleanup(staged);
            throw;
        }
    }

    static int Main(string[] args)
    {
        try
        {
            LoadPackage();
            RequireClosed();
            var view = args[2] == "64" ? RegistryView.Registry64 : RegistryView.Registry32;
            bool all = args[3] == "all";
            if (args[4] == "check") CheckInstall(args[0], args[1], view, all);
            else if (args[4] == "install") Install(args[0], args[1], view, all);
            else if (args[4] == "remove")
            {
                var hive = all ? RegistryHive.LocalMachine : RegistryHive.CurrentUser;
                if (Previous(hive, view, args[1], CheckPath(args[0])) == null)
                    Stop("등록된 설치 정보를 찾을 수 없습니다.", args[0]);
            }
            else return 3;
            return 0;
        }
        catch (Exception ex)
        {
            File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "sds-error.txt"), ex.Message, Encoding.Unicode);
            return 3;
        }
    }
}
