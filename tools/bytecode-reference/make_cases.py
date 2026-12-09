"""Writes cases.json: the scripts the reference harness compiles with Pololu's Bytecode.dll.

Each case probes one part of the encoding: every command, number syntax and ranges, how
numbers in a row are packed, the flow-control keywords, jump distances, subroutine counts,
error cases, and the example scripts from section 6.c of Pololu's Maestro user's guide
(pololu-examples.txt).
"""
import json
import pathlib

HERE = pathlib.Path(__file__).parent

COMMANDS = """QUIT RETURN DELAY GET_MS DEPTH DROP DUP OVER PICK SWAP ROT ROLL BITWISE_NOT BITWISE_AND
BITWISE_OR BITWISE_XOR SHIFT_RIGHT SHIFT_LEFT LOGICAL_NOT LOGICAL_AND LOGICAL_OR NEGATE PLUS MINUS
TIMES DIVIDE MOD POSITIVE NEGATIVE NONZERO EQUALS NOT_EQUALS MIN MAX LESS_THAN GREATER_THAN SERVO
SERVO_8BIT SPEED ACCELERATION GET_POSITION GET_MOVING_STATE LED_ON LED_OFF PWM PEEK POKE
SERIAL_SEND_BYTE CALL LITERAL LITERAL8 LITERAL_N LITERAL8_N JUMP JUMP_Z""".split()


def ones(n, value="1"):
    return " ".join([value] * n)


def cases():
    c = []
    add = lambda name, source: c.append({"name": name, "source": source})

    # One command each, plus case and operator spellings the language doesn't have.
    for k in COMMANDS:
        add(f"cmd {k}", k)
    for s in ["dup", "Dup DUP dUp", "+", "==", "<", "1+", "SERVO8"]:
        add(f"spelling {s}", s)

    # Numbers.
    for v in ["0", "1", "127", "128", "255", "256", "-1", "-2", "-128", "-255", "-256", "1000",
              "4000", "6000", "32767", "-32768", "32768", "65535", "-0", "007", "0001000",
              "0x10", "0X10", "0xa", "0xFF", "0x100", "0x7FFF", "0x8000", "0x8001", "0xFF00",
              "0xFFFE", "0xFFFF", "0x10000", "-0x10", "0x", "0b101", "$10", "1.5", "+5", "--1",
              "1e3", "1_000", "99999999999"]:
        add(f"number {v}", v)

    # Numbers in a row.
    for s in ["1 2", "1 2 3", "1 2 3 4 5 6 7 8", "300 400", "300 400 500", "1 300", "300 1",
              "1 2 3 300", "300 1 2 3", "-1 -2", "-1 5", "1 2 300 400 5", "1 DROP 2",
              "1 # comment\n2", "1#c\n2", "1\n\n2\r\n3", "1\t2\tplus"]:
        add(f"run {s!r}", s)
    for n in [31, 32, 33, 126, 127]:
        add(f"run {n} small", " ".join(str(i % 200) for i in range(n)))
        add(f"run {n} large", " ".join(str(1000 + i) for i in range(n)))
    add("run 31 small then 1 large", ones(31) + " 1000")
    add("run 32 small then 1 large", ones(32) + " 1000")
    for between in ["DROP", "a:", "begin", "sub q"]:
        tail = " repeat" if between == "begin" else " return" if between == "sub q" else ""
        add(f"run split by {between}", f"{ones(30)} {between} {ones(30)}{tail}")
    add("run split by if", "1 2 if 3 4 endif 5 6")

    # Flow control.
    for name, s in [
        ("begin repeat", "begin repeat"), ("begin dup repeat", "begin DUP repeat"),
        ("begin while repeat", "begin 1 while 2 repeat"), ("two whiles", "begin 1 while 2 while repeat"),
        ("nested whiles", "begin 1 while begin 2 while repeat repeat"),
        ("if endif", "1 if 2 endif"), ("if else endif", "1 if 2 else 3 endif"),
        ("upper case", "BEGIN REPEAT"), ("lower case if", "1 IF 2 ELSE 3 ENDIF"),
        ("nested blocks", "begin 1 if 2 begin 3 while repeat else 4 endif repeat"),
        ("while after if", "begin 1 if 2 endif 3 while repeat"),
        ("while in begin in if", "begin 1 if begin 2 while repeat endif repeat"),
        ("20 nested loops", " ".join(["begin"] * 20) + " " + " ".join(["repeat"] * 20)),
        ("goto forward", "goto a 1 a: 2"), ("goto back", "a: 1 goto a"), ("goto self", "a: goto a"),
        ("label only", "a:"), ("label at end", "1 a:"), ("label then number", "1 a: 2 goto a"),
        ("label then begin", "1 begin 2 repeat"), ("label named like a command", "dup: 1"),
        ("label starting with digit", "1a: 2"), ("label case", "Abc: goto abc"),
        ("label two colons", "a:: goto a:"), ("goto with colon", "a: goto a:"),
        ("label colon only", ":"), ("colon apart", "a : 1"),
        ("goto into block", "begin a: repeat goto a"), ("goto into sub", "goto x sub foo x: return"),
        ("label in sub", "sub foo a: goto a return"),
        ("quit in middle", "1 quit 2"), ("return outside sub", "1 return 2"),
        # errors
        ("goto undefined", "goto zz"), ("goto number", "goto 1"), ("goto keyword", "goto begin"),
        ("goto a sub", "goto foo sub foo return"), ("goto at end", "goto"), ("sub at end", "sub"),
        ("duplicate label", "a: a: 1"), ("if without endif", "1 if 2"), ("repeat alone", "repeat"),
        ("else alone", "else"), ("endif alone", "endif"), ("while alone", "while"),
        ("else twice", "1 if 2 else 3 else 4 endif"), ("while in if", "begin 1 if 2 while endif repeat"),
        ("begin unclosed in sub", "sub a begin return"),
        ("semicolon", "1 ; 2"), ("parenthesis", "( 1 )"), ("comment inside word", "du#p\n1"),
        ("no-break space", "1 2"), ("bare CR", "1\r2"), ("empty", ""),
    ]:
        add(name, s)

    # Subroutines.
    for name, s in [
        ("sub one", "sub foo 1 return"), ("sub called first", "foo 2 sub foo 1 return"),
        ("sub called after", "sub foo 1 return foo"),
        ("subs numbered by definition", "bar foo quit sub foo return sub bar return"),
        ("subs numbered by definition 2", "sub b return sub a return a b"),
        ("sub without return", "sub foo 1"), ("sub calls itself", "sub foo foo return"),
        ("sub nested in sub", "sub a sub b return return"), ("sub case", "sub Foo return foo FOO"),
        ("sub and label same name", "foo: sub foo return"), ("sub with own-name label", "sub x x: goto x return"),
        ("block across sub", "begin sub f repeat return"), ("if in sub", "sub f 1 if 2 endif return"),
        ("sub name with digit first", "sub 1foo return"), ("sub name underscore", "sub _f_1 return _f_1"),
        ("sub name with dot", "sub a.b return"), ("sub name with colon", "sub a: return"),
        ("CRC ignores sub names 1", "foo sub foo return"), ("CRC ignores sub names 2", "bar sub bar return"),
        # errors
        ("undefined sub", "foo"), ("label used as sub", "a: a"), ("duplicate sub", "sub a return sub a return"),
        ("sub named like a command", "sub dup return"), ("sub named like a keyword", "sub begin return"),
        ("sub named goto", "sub goto return"), ("sub named like a number", "sub 5 return"),
    ]:
        add(name, s)
    for n in [1, 2, 63, 64, 65, 127, 128, 129, 130, 200]:
        defs = " ".join(f"sub s{i} return" for i in range(n))
        add(f"{n} subs", " ".join(f"s{i}" for i in range(n)) + " QUIT " + defs)
    defs = " ".join(f"sub s{i} return" for i in range(130))
    add("130 subs, called out of order", "s129 s0 s128 QUIT " + defs)
    add("130 subs, defined before calls", defs + " s129 s128 s127 s0")

    # Jump distances: GOTO forward over n bytes, and REPEAT back over n bytes.
    for n in [0, 1, 10, 125, 126, 127, 128, 255, 256, 257, 1000]:
        add(f"goto over {n} bytes", "goto a " + " DUP" * n + " a: QUIT")
        add(f"repeat over {n} bytes", "begin" + " DUP" * n + " repeat")

    # Pololu's example scripts, section 6.c of the Maestro user's guide.
    text = (HERE / "pololu-examples.txt").read_text(encoding="utf-8").replace("\r\n", "\n")
    for part in text.split("=== ")[1:]:
        name, _, source = part.partition("\n")
        add(f"pololu {name.strip()}", source)

    # The sample scripts in samples/ and samples/mini/, named by their path in samples/.
    samples = HERE.parent.parent / "samples"
    for path in sorted(samples.glob("*.txt")) + sorted(samples.glob("mini/*.txt")):
        add(f"sample {path.relative_to(samples).as_posix()}", path.read_text(encoding="utf-8").replace("\r\n", "\n"))
    return c


if __name__ == "__main__":
    out = HERE / "cases.json"
    with open(out, "w", encoding="utf-8", newline="\n") as f:   # LF line endings (project policy)
        f.write(json.dumps(cases(), indent=1, ensure_ascii=False) + "\n")
    print(f"wrote {out}")
