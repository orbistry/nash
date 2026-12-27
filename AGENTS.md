# Nash

A programming language targeting Untyped Plutus Core (UPLC), starting with an aggressive Data-Oriented Design (DOD) UPLC virtual machine written in [Blood](https://blood-lang.org).

## Workspace Layout

- `workspace.blood` — Blood workspace root (`members: ["packages/uplc"]`).
- `packages/uplc/` — Data-oriented linearized-bytecode UPLC virtual machine (`namespace uplc`):
  - `src/types.blood` — Hash-consed SoA `TypePool` (`TypeNode.SoA`), `Version` (`1.0.0`/`1.1.0`/`1.2.0`), `PlutusVersion` (`V1`–`V4`), and all 106 Batch 1–7 builtin metadata (tags `0..=105`).
  - `src/val.blood` — Packed 64-bit `Val` (4-bit tag + 60-bit inline `SmallInt`, zero-alloc `Lam`/`Delay` closures, direct `(offset, len)` byte/str slab slices, zero-alloc `Builtin0`, dense `u32` SoA handles, `VAL_ARRAY`, and `VAL_EXT` sub-tags for `Value` and BLS12-381).
  - `src/arena.blood` — Unified `VmArena` with packed 16-byte hot stack/env `Vec`s (`EnvSlot` Myers random-access De Bruijn stack, `Frame`) and `@derive(Copy, std.SoA)` pools (`DataNode.SoA`, `ListVal.SoA`/`ListCell.SoA`, `PairVal.SoA`, `ConstrVal.SoA`, `ArrayVal.SoA`, `ValueVal.SoA`/`ValueEntry.SoA`, `BuiltinPartial.SoA`) plus BLS12-381 pools and O(1) warm `reset_to(ArenaMark)` reuse.
  - `src/ast.blood` — Flat SoA `ProgramAst` (`TermNode.SoA`) with iterative De Bruijn closed-term scope checking.
  - `src/cbor_data.blood` — Appendix B Plutus `Data` CBOR encoder and decoder (64-byte chunked byte strings, tags 121–127 / 1280–1400 / 102, tags 2/3 bignums, canonical `serialiseData`).
  - `src/flat.blood` — Appendix C bit-level Flat binary encoder and decoder directly over `ProgramAst` and `VmArena` (including `array`, `value`, and Appendix C.3.4 BLS12-381 constant rejection).
  - `src/text.blood` — Textual UPLC parser (named lexical scoping -> De Bruijn, comments, constants including `array`/`value`/BLS types, nested `Data`, `constr`/`case`) and runtime `Val` formatter.
  - `src/ir.blood` — 8-byte fixed-width linearized bytecode IR (`Instr`, `ProgramIR`), AST-to-IR compiler with exact-CEK superinstructions (`OP_FORCE_BUILTIN`, `OP_FORCE_VAR`, `OP_APPLY_VAR/CONST/LAM/DELAY`), and disassembler.
  - `src/budget.blood` — `ExBudget`, Plutus V1–V4 step cost models, and all 106 Batch 1–7 builtin costing functions.
  - `src/ripemd160.blood` — Pure-Blood ISO/IEC 10118-3 RIPEMD-160 hash (Batch 5).
  - `src/secp256k1.blood` — Pure-Blood `[u64; 4]` secp256k1 ECDSA (strict LOW-S) and BIP-340 Schnorr verifier (Batch 3).
  - `src/bls12_381_consts.blood` & `src/bls12_381.blood` — Pure-Blood Montgomery CIOS `[u64; 6]` BLS12-381 `Fp`/`Fp2`/`Fp6`/`Fp12`, `G1`/`G2`, Zcash compress/uncompress with Scott-2021 subgroup checks, Optimal Ate pairing, MSM, and RFC 9380 `hashToGroup` (Batches 4 & 6).
  - `src/value.blood` — Data-oriented Cardano `Value` engine with inline signed 128-bit `I128` arithmetic, O(log n) `lookupCoin`, O(n+m) `unionValue`, and Batch 7 CIP-0168 policy operations.
  - `src/crypto.blood` — `uplc.Crypto` Blood service and pure-Blood `PureCrypto` default layer (zero C FFI, native + WASM portable).
  - `src/builtins.blood` — All 106 Batch 1–7 built-in functions (tags `0..=105`) with 60-bit `SmallInt` fast paths, `BigInt` slow paths, bitwise ops, `expModInteger`, arrays, values, and zero-copy `ByteString`/`Data` operations.
  - `src/vm.blood` — Linearized bytecode CEK dispatch loop (`run_ir`, `eval_text`, `eval_flat`) including casing on built-in constants (Section 2.2.1.4 / Table 4.8: `unit`, `bool`, `integer`, `list`, `pair`, and UPLC 1.2.0+ `data`).
  - `src/vm_tests.blood` — Conformance tests for all Batches 1–7 and casing on constants, differential raw-IR vs optimized-IR parity tests (exact output + exact `ExBudget`), Flat roundtrips, and `@budget(max_heap_allocs: 0)` warm zero-allocation checks.
  - `src/bench.blood` — `blood bench` benchmark suite.

## Workflow

```sh
blood test                      # inner loop (incremental verdict cache)
blood check                     # full type & ownership gate
blood lint                      # zero-warning lint gate (all workspace members)
blood bench                     # microbenchmarks (raw IR vs opt IR, SOP, Data+CBOR, Flat, Value, secp256k1, BLS12-381)
```

## Conventions

- Keep all hot-path runtime values in 64-bit `Val` and contiguous `@derive(Copy, std.SoA)` arenas; avoid `Box<T>` and recursive heap enums.
- Every IR optimization MUST preserve 100% exact CEK semantics, evaluation order, error behavior, and `ExBudget` parity against `compile_ir(ast, false)`.
- Keep crypto behind the `uplc.Crypto` service with pure-Blood `PureCrypto` as the default layer so native FFI layers remain optional and WASM builds stay zero-FFI.
- Write `pub` on exported items/fields and `priv` on internal helpers; keep `blood check` and `blood lint` clean with zero warnings.
