# Bytecode reference

Runs Pololu's script compiler, `Bytecode.dll` from the
[Pololu USB SDK](https://github.com/pololu/pololu-usb-sdk/tree/master/Maestro/Bytecode),
on a set of test scripts and records what it produces. The DLL has no source; this is how
the encoding in [docs/maestro-script-bytecode.md](../../docs/maestro-script-bytecode.md)
was worked out, and `golden.json` is the expected output for an in-app compiler.

- `make_cases.py` writes `cases.json`, the test scripts (one per encoding question, plus
  error cases).
- `pololu-examples.txt`: the example scripts from section 6.c of Pololu's Maestro user's
  guide, used as more test scripts.
- `Program.cs`: loads the DLL and compiles each case for the Micro Maestro and for the Mini
  Maestros.
- `golden.json` (committed): per case, the source and, for `micro` and `mini`, either
  `bytes` (hex), `length`, `crc` (SCRIPT_CRC value) and `subroutines`
  (`name`, `address`, `opcode`: 0x80–0xFF, or 0x36 for one called with CALL), or `error`
  (the compiler's message).

To regenerate, with the .NET 6 SDK or later (the DLL is .NET Framework 2.0 and loads fine
in .NET 6 for this):

```bash
curl -L -o Bytecode.dll https://raw.githubusercontent.com/pololu/pololu-usb-sdk/master/Maestro/Bytecode/Bytecode.dll
```

```bash
python make_cases.py
```

```bash
dotnet run -- compile cases.json golden.json
```

`dotnet run -- dict` prints the compiler's command-to-opcode table. `Bytecode.dll`,
`cases.json`, `bin/` and `obj/` are not committed.
