using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using Microsoft.Win32;

// Windows 설치본에만 내장. .NET Framework 4 기본 컴파일러(C# 5)로 빌드한다.
internal static class InstallSafety
{
    const string Uninstaller = "Uninstall SDStudio.exe";
    static readonly StringComparer Names = StringComparer.OrdinalIgnoreCase;
    static readonly Dictionary<string, bool> Package = new Dictionary<string, bool>(Names);

    static void LoadPackage()
    {
        using (var input = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("files")))
        {
            string line;
            while ((line = input.ReadLine()) != null)
                Package.Add(line.Substring(1), line[0] == 'D');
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

    static void Inspect(string root, string relative)
    {
        foreach (var item in Directory.EnumerateFileSystemEntries(Path.Combine(root, relative)))
        {
            var name = Path.Combine(relative, Path.GetFileName(item));
            var attr = File.GetAttributes(item);
            bool directory = false;
            if ((attr & FileAttributes.ReparsePoint) != 0 || !Package.TryGetValue(name, out directory) ||
                directory != ((attr & FileAttributes.Directory) != 0))
                Stop("기존 설치 폴더에 확인할 수 없는 항목이 있습니다. 백업 후 설치 폴더 밖으로 옮겨 주세요.", item);
            if (directory) Inspect(root, name);
        }
    }

    static string Previous(RegistryHive hive, RegistryView view, string guid)
    {
        using (var key = RegistryKey.OpenBaseKey(hive, view))
        using (var app = key.OpenSubKey(@"Software\" + guid))
        using (var uninstall = key.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + guid))
        {
            if (app == null && uninstall == null) return null;
            var location = app == null ? null : app.GetValue("InstallLocation") as string;
            var command = uninstall == null ? null : uninstall.GetValue("UninstallString") as string;
            return CheckPrevious(location, command);
        }
    }

    static string CheckPrevious(string location, string command)
    {
        if (String.IsNullOrEmpty(location) || String.IsNullOrEmpty(command) ||
            !command.StartsWith("\"" + Path.Combine(location, Uninstaller) + "\"", StringComparison.OrdinalIgnoreCase))
            Stop("이전 설치 위치와 제거 프로그램의 등록 정보가 일치하지 않습니다.", location);
        var root = CheckPath(location);
        Inspect(root, "");
        foreach (var name in new[] { "SDStudio.exe", @"resources\app.asar", Uninstaller })
            if (!File.Exists(Path.Combine(root, name))) Stop("이전 설치 파일을 확인할 수 없습니다.", root);
        return root;
    }

    static void CheckInstall(string raw, string guid, RegistryView view, bool all)
    {
        var target = CheckPath(raw);
        var user = Previous(RegistryHive.CurrentUser, view, guid);
        var machine = Previous(RegistryHive.LocalMachine, view, guid);
        foreach (var old in new[] { user, machine })
            if (old != null && target.StartsWith(old + "\\", StringComparison.OrdinalIgnoreCase))
                Stop("기존 설치 폴더 안에 다시 설치할 수 없습니다.", target);

        if (Names.Equals(target, user) || (all && Names.Equals(target, machine))) return;
        if (Attributes(target).HasValue)
            foreach (var item in Directory.EnumerateFileSystemEntries(target))
                Stop("새 설치에는 빈 폴더를 선택하세요. 기존 파일은 변경하지 않았습니다.", target);
    }

    static int Main(string[] args)
    {
        try
        {
            LoadPackage();
            CheckInstall(args[0], args[1], args[2] == "64" ? RegistryView.Registry64 : RegistryView.Registry32, args[3] == "all");
            return 0;
        }
        catch (Exception ex)
        {
            File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "sds-error.txt"), ex.Message, Encoding.Unicode);
            return 3;
        }
    }
}
