using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

/// <summary>
/// Chrome native-messaging host. Starts whisper-server while the voice page
/// is connected and stops it when Chrome closes this process.
/// </summary>
internal static class WhisperHost {
    const int JobObjectExtendedLimitInformation = 9;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

    static IntPtr jobHandle = IntPtr.Zero;

    static int Main() {
        try {
            var startBytes = ReadMessage();
            if (startBytes == null) return 0;
            var start = Encoding.UTF8.GetString(startBytes);
            if (start.IndexOf("\"start\"", StringComparison.Ordinal) < 0) {
                Send("{\"ok\":false,\"error\":\"Comando do Whisper desconhecido.\"}");
                return 1;
            }

            var dir = Path.GetDirectoryName(typeof(WhisperHost).Assembly.Location);
            var configPath = Path.Combine(dir, "whisper.config.json");
            if (!File.Exists(configPath)) {
                Send("{\"ok\":false,\"error\":\"Falta native/whisper.config.json.\"}");
                return 1;
            }

            var config = File.ReadAllText(configPath);
            var exe = JsonString(config, "exe");
            var model = JsonString(config, "model");
            var port = JsonInt(config, "port");
            if (string.IsNullOrEmpty(exe) || string.IsNullOrEmpty(model) || port <= 0) {
                Send("{\"ok\":false,\"error\":\"whisper.config.json está incompleto.\"}");
                return 1;
            }
            if (!File.Exists(exe)) {
                Send("{\"ok\":false,\"error\":\"Não achei o whisper-server.exe. Confira o caminho em native/whisper.config.json.\"}");
                return 1;
            }
            if (!File.Exists(model)) {
                Send("{\"ok\":false,\"error\":\"Não achei o modelo ggml-medium.en.bin.\"}");
                return 1;
            }

            StopPreviousServer();
            CreateKillOnCloseJob();

            var psi = new ProcessStartInfo();
            psi.FileName = exe;
            psi.Arguments = "-m \"" + model + "\" -l en --host 127.0.0.1 --port " + port + " --no-gpu";
            psi.WorkingDirectory = Path.GetDirectoryName(exe);
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;

            var log = new StringBuilder();
            var proc = Process.Start(psi);
            if (proc == null) {
                Send("{\"ok\":false,\"error\":\"Não foi possível iniciar o whisper-server.\"}");
                return 1;
            }
            proc.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { AppendLog(log, e.Data); };
            proc.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { AppendLog(log, e.Data); };
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();

            if (jobHandle != IntPtr.Zero) {
                AssignProcessToJobObject(jobHandle, proc.Handle);
            }

            if (!WaitForPort(proc, port, 90000)) {
                try { if (!proc.HasExited) proc.Kill(); } catch { }
                var detail = log.ToString().Trim().Replace("\r", " ").Replace("\n", " ");
                if (detail.Length > 240) detail = detail.Substring(detail.Length - 240);
                var error = "O Whisper não abriu a porta " + port + ".";
                if (detail.Length > 0) error += " " + detail.Replace("\"", "'");
                Send("{\"ok\":false,\"error\":\"" + error + "\"}");
                return 1;
            }

            Send("{\"ok\":true,\"port\":" + port + "}");

            // Stay alive until Chrome disconnects, then stop the server.
            while (ReadMessage() != null) { }
            try { if (!proc.HasExited) proc.Kill(); } catch { }
            return 0;
        } catch (Exception ex) {
            try {
                var message = ex.Message.Replace("\\", "\\\\").Replace("\"", "'");
                Send("{\"ok\":false,\"error\":\"" + message + "\"}");
            } catch { }
            return 1;
        }
    }

    static void AppendLog(StringBuilder log, string line) {
        if (string.IsNullOrEmpty(line)) return;
        lock (log) {
            if (log.Length > 4000) log.Remove(0, 2000);
            log.AppendLine(line);
        }
    }

    static void StopPreviousServer() {
        foreach (var proc in Process.GetProcessesByName("whisper-server")) {
            try {
                proc.Kill();
                proc.WaitForExit(4000);
            } catch { }
        }
    }

    static bool WaitForPort(Process proc, int port, int timeoutMs) {
        var start = DateTime.UtcNow;
        while ((DateTime.UtcNow - start).TotalMilliseconds < timeoutMs) {
            if (proc.HasExited) return false;
            try {
                using (var client = new TcpClient()) {
                    var task = client.ConnectAsync("127.0.0.1", port);
                    if (task.Wait(500) && client.Connected) return true;
                }
            } catch { }
            System.Threading.Thread.Sleep(300);
        }
        return false;
    }

    static string JsonString(string json, string key) {
        var match = Regex.Match(json, "\"" + key + "\"\\s*:\\s*\"((?:\\\\.|[^\"])*)\"");
        if (!match.Success) return null;
        return match.Groups[1].Value.Replace("\\\\", "\\").Replace("\\\"", "\"");
    }

    static int JsonInt(string json, string key) {
        var match = Regex.Match(json, "\"" + key + "\"\\s*:\\s*(\\d+)");
        if (!match.Success) return 0;
        return int.Parse(match.Groups[1].Value);
    }

    static byte[] ReadMessage() {
        var stdin = Console.OpenStandardInput();
        var header = ReadExact(stdin, 4);
        if (header == null) return null;
        var length = BitConverter.ToInt32(header, 0);
        if (length <= 0 || length > 1024 * 1024) return null;
        return ReadExact(stdin, length);
    }

    static byte[] ReadExact(Stream stream, int length) {
        var buffer = new byte[length];
        var got = 0;
        while (got < length) {
            var n = stream.Read(buffer, got, length - got);
            if (n <= 0) return null;
            got += n;
        }
        return buffer;
    }

    static void Send(string json) {
        var body = Encoding.UTF8.GetBytes(json);
        var header = BitConverter.GetBytes(body.Length);
        var stdout = Console.OpenStandardOutput();
        stdout.Write(header, 0, 4);
        stdout.Write(body, 0, body.Length);
        stdout.Flush();
    }

    static bool CreateKillOnCloseJob() {
        jobHandle = CreateJobObject(IntPtr.Zero, null);
        if (jobHandle == IntPtr.Zero) return false;
        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        var length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
        var ptr = Marshal.AllocHGlobal(length);
        try {
            Marshal.StructureToPtr(info, ptr, false);
            return SetInformationJobObject(jobHandle, JobObjectExtendedLimitInformation, ptr, (uint)length);
        } finally {
            Marshal.FreeHGlobal(ptr);
        }
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, IntPtr lpInfo, uint cbInfo);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }
}
