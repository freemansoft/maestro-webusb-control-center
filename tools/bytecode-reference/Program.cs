// Runs Pololu's closed-source script compiler (Bytecode.dll from the Pololu USB SDK) as a
// black box, to record what bytes it produces. See README.md in this folder.
//
//   dotnet run -- dict                      keyword -> opcode table the compiler uses
//   dotnet run -- compile cases.json out.json
//
// cases.json is [{"name": ..., "source": ...}]. out.json has, per case, the result for the
// Micro Maestro (isMiniMaestro = false) and the Mini Maestros (true): the bytecode, the CRC
// the SDK stores in SCRIPT_CRC, and the subroutine table, or the compiler's error.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using Pololu.Usc.Bytecode;

class Program
{
    static string Hex(IEnumerable<byte> b) => string.Join(" ", b.Select(x => x.ToString("X2")));

    static object Compile(string source, bool mini)
    {
        try
        {
            BytecodeProgram p = BytecodeReader.Read(source, mini);
            List<byte> bytes = p.getByteList();
            var subs = p.subroutineAddresses
                .OrderBy(kv => kv.Value)
                .Select(kv => new { name = kv.Key, address = kv.Value, opcode = p.subroutineCommands[kv.Key] })
                .ToList();
            return new { bytes = Hex(bytes), length = bytes.Count, crc = p.getCRC(), subroutines = subs };
        }
        catch (Exception e)
        {
            string message = (e.InnerException ?? e).Message;
            int at = message.IndexOf("   at ");        // drop .NET stack traces folded into messages
            if (at >= 0) message = message.Substring(0, at);
            return new { error = message.Trim() };
        }
    }

    static void Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "dict")
        {
            MethodInfo init = typeof(BytecodeReader).GetMethod("initDictionary",
                BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.Static);
            init.Invoke(null, null);
            FieldInfo field = typeof(BytecodeReader).GetField("dictionary",
                BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.Static);
            var dictionary = (Dictionary<string, Opcode>)field.GetValue(null);
            foreach (var kv in dictionary.OrderBy(k => (int)k.Value))
                Console.WriteLine($"0x{(int)kv.Value:X2} {kv.Key}");
            return;
        }
        if (args.Length == 3 && args[0] == "compile")
        {
            var cases = JsonSerializer.Deserialize<List<Dictionary<string, string>>>(File.ReadAllText(args[1]));
            var results = cases.Select(c => new
            {
                name = c["name"],
                source = c["source"],
                micro = Compile(c["source"], false),
                mini = Compile(c["source"], true),
            });
            // LF line endings (project policy), not Windows' CRLF from Environment.NewLine.
            string json = JsonSerializer.Serialize(results, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(args[2], json.Replace("\r\n", "\n") + "\n");
            return;
        }
        Console.Error.WriteLine("usage: dict | compile cases.json out.json");
        Environment.Exit(2);
    }
}
