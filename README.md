# Nash

A programming language targeting Untyped Plutus Core (UPLC), built in [Blood](https://blood-lang.org).

## Phase 1: Data-Oriented UPLC Virtual Machine (`packages/uplc`)

`packages/uplc` implements an aggressive Data-Oriented Design (DOD) Untyped Plutus Core virtual machine featuring:

- **Packed 64-bit `Val`**: 4-bit tag + 60-bit payload fitting in a single register — inline signed 60-bit `SmallInt`, zero-allocation `Lam` and `Delay` closures, direct `(offset, len)` slices into immutable byte/string slabs, zero-allocation unapplied/forced `Builtin0` state, `Array`, and `VAL_EXT` sub-tagged handles for `Value` and BLS12-381 elements.
- **Linearized 8-byte Bytecode IR (`ProgramIR`)**: compiles compact 12-byte `ProgramAst` nodes into a straight-line 8-byte instruction stream (8 instructions per 64-byte cache line) with left-spine fallthrough and 12 exact-CEK, ExBudget-identical superinstructions (`OP_FORCE_BUILTIN`, `OP_FORCE_VAR`, `OP_FORCE_DELAY`, `OP_APPLY_VAR`, `OP_APPLY_CONST`, `OP_APPLY_LAM`, `OP_APPLY_DELAY`, `OP_APPLY_LAMBDA`, `OP_LET_VAR`, `OP_LET_CONST`, `OP_LET_LAM`, `OP_LET_DELAY`).
- **Tight Uniform CEK Loop (`run_ir_uniform`)**: nested Compute/Return dispatch loops (zero mode flag), `slippage = 200` step-budget batching (exact Plutus ExBudget semantics), in-place frame overwrite (`FRAME_APPLY_ARG` -> `FRAME_APPLY_FUN`), and out-of-line cold builtin/`case`/deep-env helpers to keep the hot loop L1i-resident.
- **Contiguous SoA Arenas (`VmArena`)**: packed 16-byte hot stack/env `Vec`s (Myers random-access De Bruijn environment with inline `O(1)` index-1/2 lookup and `O(log d)` deep lookup, plus explicit CEK frame stack) and `@derive(Copy, std.SoA)` pools for Plutus `Data` (zero-alloc `unConstrData`/`unMapData`/`unListData`/`constrData`/`mapData`/`listData` + leaf fast paths), persistent `O(1)` lists, pairs, SOP constructors, arrays, canonical sorted `Value` tables (inline signed 128-bit `I128`), and partial builtin applications — with `O(1)` warm `reset_to(ArenaMark)` reuse (`@budget(max_heap_allocs: 0)` verified).
- **Appendix B & C Codecs + Textual UPLC**: 64-bit shift-register Flat binary decoder/encoder with inline De Bruijn scope checking, direct-to-slab byte/string/CBOR `Data` decoding (single-chunk zero-copy CBOR slices, reusable scratch buffers), canonical Cardano CBOR Plutus `Data` codec (64-byte chunked byte strings, tags 121–127 / 1280–1400 / 102, tags 2/3 bignums), and textual UPLC parser/formatter.
- **Full Nov 2026 Formal Spec Coverage (All 106 Builtins, Batches 1–7)**:
  - **Batches 1–2 (`0..=51`)**: integers, bytestrings, SHA-256, SHA3-256, BLAKE2b-256, Ed25519, strings, control, pairs, lists, `Data`, `serialiseData`.
  - **Batch 3 (`52..=53`)**: secp256k1 ECDSA (strict LOW-S) & BIP-340 Schnorr.
  - **Batch 4 (`54..=74`)**: BLS12-381 G1/G2/Pairing + RFC 9380 `hashToGroup`, Keccak-256, BLAKE2b-224, `integerToByteString`, `byteStringToInteger`.
  - **Batch 5 (`75..=86`)**: all 11 bitwise bytestring operations + RIPEMD-160.
  - **Batch 6 (`87..=100`)**: `expModInteger`, `dropList`, `array` builtins, BLS12-381 G1/G2 `multiScalarMul`, CIP-0153 `Value` builtins.
  - **Batch 7 (`101..=105`)**: `multiIndexArray`, CIP-0168 `policies`, `assetCount`, `keepPolicies`, `dropPolicies`.
  - **SOP & Casing on Built-in Constants (Table 4.8)**: `constr`/`case` plus casing on `unit`, `bool`, `integer`, `list`, `pair`, and UPLC `1.2.0+` `data` (`Constr`).
- **Dynamic Cardano Ledger Cost Models & Protocol Gating (`CostModel`)**: flat inline `[BuiltinCostModel; 106]` table (zero pointers, zero heap allocs, `CF_CONST` O(1) bypass, saturating `SatInt` arithmetic), supporting `CostModel.from_ledger_params` for V1 (351), V2 (351), and V3/V4 (369) positional ledger arrays with Plutus `maxBound` short-list fill, `SemanticsVariant` A–E overrides, and O(1) `PlutusVersion × ProtocolVersion` (Alonzo PV5 through Dijkstra PV12) builtin and `Data`-case gating.
- **Pluggable Crypto Service (`uplc.Crypto`)**: 100% pure-Blood `PureCrypto` default layer (including pure-Blood RIPEMD-160, secp256k1, and Montgomery CIOS BLS12-381 — zero C FFI, native + WebAssembly portable), swappable with native FFI layers via Blood's `provide` effect system.

## Phase 2: Nash Language & Compiler (`packages/nash`)

`packages/nash` implements the **Nash** smart-contract language and compiler targeting **UPLC 1.2+** directly (full spec in [`DESIGN.md`](DESIGN.md)):

- **Minimal, Declarative Surface Language**: Indentation-based syntax, HM type inference with generic user types and bidirectional lambda inference, 1-bit failure effect (`fn` total vs `fn?` failable vs `script`), two-continuation CPS (`holds`, `opt`, `else`), pipe-to-last (`|>`) with `_` partial application, and `@list` / `@map` / `@transparent` CBOR `Data` codecs.
- **Provenance-Driven Decoding**: `let` (total), `let!` (trusted zero-copy `RawData`), `let?` (shallow/lazy outer-tag & arity checked), `let*` (deep recursive single-pass validation including cyclic types), and pure total `data.is_valid(d) -> Bool`.
- **First-Class Queries, Fusion, & Lints**: `some`, `only`, `all`, `none`, `sum`, `count`, `fold`, `by idx`, and `xs[i] where P` with vertical + horizontal multi-query fusion (e.g. `only` + `sum` over `tx.outputs` compiled into a single UPLC 1.2 `case` traversal), cost-driven `listToArray` + `indexArray` hoisting guided by Plutus V4's `CostModel`, demand-driven `RawData` / `Projected` / `Native` representation inference with boundary specialization, and smart-contract query lints (`nash::lint::some_continuing_output`, `nash::lint::linear_scan_indexable`).
- **Slotted E-Graph Optimizer & Content Addressing**: Alpha-equivalent Slotted E-Graph rewriting with `CostModel`-weighted extraction (`balanced | budget | size`), alpha-normalized semantic BLAKE2b-256 hashing, pure-Blood `bsqlite` `.nash/store.db` artifact & test-delta caching, and compile-time `script_bytes(...)` DAG folding on `packages/uplc`.
- **Vendor-First Package System & Bundled Stdlib**: Three disjoint import roots (bundled stdlib, package-local `~/`, external `@author/package` vendored cleanly into committed `packages/<author>/<pkg>/` with provenance + BLAKE2b-256 hash-pinned `nash.lock` and `nash pkg {add, update, prune, verify, lock}` — keeping `check`/`build`/`test`/`fmt` 100% offline), canonical 3-section sorted `nash fmt`, full UPLC 1.2 stdlib (`int`, `bytes`, `bytes/bits`, `string`, `list`, `array`, `pair`, `map`, `value`, `data`, `crypto/*`, `option`, `debug`), plus 9 ordinary Nash-source bundled Plutus V3/V4 modules (`cardano`, `cardano/address`, `cardano/assets`, `cardano/certificate`, `cardano/context`, `cardano/governance`, `cardano/interval`, `cardano/mock`, `cardano/transaction`).
- **In-Process Testing, `@budget`, Profiling, & Fuzzing**: Executes `test` and type-driven `fuzz` properties (with deterministic `--seed` and automatic shrinking) directly on `packages/uplc`, enforcing `@budget(cpu, mem, size)` ceilings and offering per-constraint ExBudget attribution via `nash test --profile`.
- **Runnable Examples (`examples/`)**: [`examples/escrow`](examples/escrow), [`examples/multisig`](examples/multisig), [`examples/vesting`](examples/vesting), [`examples/dex`](examples/dex) (fused `only`+`sum` AMM pool + compile-time `script_bytes` LP minting policy), and [`examples/governance`](examples/governance) (Conway voting/certifying/rewarding/proposing guardrail).

## Commands

```sh
blood check                                          # Type & ownership verification (uplc + nash)
blood lint packages/uplc/src/ packages/nash/src/     # Zero-warning lint gate
blood test                                           # UPLC conformance/differential + Nash compiler tests
blood bench                                          # UPLC VM microbenchmarks (-O3)
```

Nash CLI (`packages/nash/src/main.blood`):

```sh
nash new   <path|@author/pkg> [--name @author/pkg] [--lib]
nash init  [path] [--name @author/pkg] [--lib]
nash check <path> [--release] [--semantic-hash] [-O balanced|budget|size] [--no-opt]
nash build <path> [--release] [-O balanced|budget|size] [--no-opt] [--no-cache]
nash test  <path> [-k TEXT]... [--exact] [--list] [--release] [-O balanced|budget|size] [--no-opt] [--no-cache] [--fuzz-runs N] [--seed S] [--profile]
nash fmt   <path> [--check]
nash pkg   add <@author/pkg[@ref]> [-C DIR] [--git URL] [--rev REF] [--path DIR] [--subdir DIR]
nash pkg   update [@author/pkg] [-C DIR] [--rev REF]
nash pkg   prune|verify|lock [-C DIR]
```

## Conformance & Benchmarks (`packages/uplc`, Blood `0.0.22`, Linux x86-64-v3, `-O3`)

- **Upstream `IntersectMBO/plutus` Conformance (`1.73.0.0`)**: **1,097 / 1,097** released V1–V4 tests pass (**791/791** exact `cpu` AND `mem` budget matches with **0 diffs**, **240/240** eval failures, **66/66** parse failures; the remaining 5 unreleased `dropList` counting-mode cases properly hit `.OutOfBudget` in restricting mode).

### Real-World 89 Plutus Mainnet Validator Suite (`plutigo/tests/bench/*.flat`, 20-iter medians, full dynamic `CostModel` ExBudget)

| Engine | Eval Sum | Eval Geomean | Decode+Compile | End-to-End Sum | E2E Geomean | Nash Script Wins (Eval / E2E) |
|---|---:|---:|---:|---:|---:|---:|
| **Nash (`packages/uplc`, Blood)** | **33.35 ms** | **298.3 µs** | **20.12 ms** | **53.48 ms** | **507.9 µs** | — |
| Plutigo (Go 1.26) | 52.63 ms | 483.2 µs | 23.24 ms | 75.88 ms | 731.3 µs | **89/89** (1.58×) / **89/89** (1.42×) |
| Amaru `uplc-turbo` (Rust Bytecode) | 55.69 ms | 516.1 µs | 23.08 ms | 78.77 ms | 763.9 µs | **89/89** (1.67×) / **89/89** (1.47×) |
| Amaru `uplc` (Rust AST CEK) | 80.43 ms | 736.5 µs | 17.91 ms | 98.34 ms | 931.9 µs | **89/89** (2.41×) / **89/89** (1.84×) |
| Plutuz (Zig 0.15.2 `ReleaseFast`) | 77.52 ms | 693.2 µs | 31.33 ms | 108.85 ms | 1026.5 µs | **89/89** (2.32×) / **89/89** (2.04×) |

- **89/89 mainnet validators pass** with **0 `cpu` diffs AND 0 `mem` diffs** against Plutigo and Haskell `uplc` `1.73.0.0`.
- Nash's **End-to-End** total (**53.48 ms**, including Flat decode + De Bruijn scope check + CBOR `Data` decode + IR compile + dynamic-cost-model VM eval) is faster than Amaru `uplc-turbo`'s (**55.69 ms**) **Eval-only** total and essentially ties Plutigo's (**52.63 ms**) **Eval-only** total.

### Microbenchmarks (`blood bench`)

| Benchmark | Median | Peak RSS |
|---|---:|---:|
| `uplc.bench_value_ops` | 883 ns | 1.5 MiB |
| `uplc.bench_data_serialise_blake2b` | 1.41 µs | 1.6 MiB |
| `uplc.bench_flat_decode_and_compile` | 3.03 µs | 1.6 MiB |
| `uplc.bench_sop_loop_100` | 65.2 µs | 1.6 MiB |
| `uplc.bench_secp256k1_schnorr` (pure Blood) | 166.2 µs | 1.5 MiB |
| `uplc.bench_fib15_opt_ir` | 1.00 ms | 1.9 MiB |
| `uplc.bench_fib15_raw_ir` | 1.21 ms | 2.0 MiB |
| `uplc.bench_bls12_381_pairing` (pure Blood) | 11.3 ms | 1.5 MiB |

### Head-to-Head Compiler Benchmarks: Nash vs Aiken `v1.1.24` (`aiken-lang/stdlib v4.0.0`)

All 6 real-world validators were compiled in silent release mode (Nash `--release -O balanced` targeting UPLC `1.2.0`; Aiken `aiken build --trace-level silent` targeting UPLC `1.1.0`, CIP-57 CBOR wrapper unwrapped to raw Flat bytes) and evaluated on [`packages/uplc`](packages/uplc/src/vm.blood) under the identical Plutus V4 (Dijkstra) `CostModel` with **byte-for-byte identical canonical Plutus V3 CBOR `ScriptContext` inputs** (275/275 positive and negative evaluations matched with 0 mismatches).

#### Raw Flat Script Size (Unapplied, Lower is Better)

| Validator | Nash (`-O balanced`) | Aiken (Idiomatic) | Aiken (Hand-Tuned / Fused) | Nash vs Aiken Idiomatic |
|---|---:|---:|---:|---:|
| `escrow` | **247 B** | 640 B | 453 B (`drop_list`+`Value`) | **2.59× smaller** (1.83× vs tuned) |
| `vesting` | **204 B** | 376 B | — | **1.84× smaller** |
| `multisig` | **135 B** | 193 B | — | **1.43× smaller** |
| `amm_pool` | **274 B** | 963 B | 862 B (single-pass + `Value`) | **3.51× smaller** (3.15× vs fused+Val) |
| `batch_payout` (3-idx) | **225 B** | 652 B | 490 B (`drop_list`+`Value`) | **2.90× smaller** (2.18× vs tuned) |
| `governance_guard` | **338 B** | 647 B | — | **1.91× smaller** |

#### Execution Budget (Plutus V4 / Dijkstra `CostModel`, Lower is Better)

| Validator / Case | Nash (`-O balanced`) CPU / Mem / Steps | Aiken `v1.1.24` CPU / Mem / Steps | Nash vs Aiken |
|---|---:|---:|---|
| `escrow` `claim_16out_idx12` | **7.67M / 27.0k / 211** | 25.13M / 77.2k / 601 *(tuned: 17.35M / 47.0k / 368)* | **3.28× CPU · 2.86× Mem** *(tuned: 2.26× / 1.74×)* |
| `escrow` `cancel` | **3.03M / 16.2k / 130** | 9.76M / 29.9k / 235 | **3.22× CPU · 1.85× Mem** |
| `vesting` `claim_10sig` | **6.31M / 33.2k / 264** | 19.28M / 60.0k / 487 | **3.06× CPU · 1.81× Mem** |
| `vesting` `reclaim_10sig` | **5.07M / 27.0k / 212** | 14.84M / 48.8k / 393 | **2.93× CPU · 1.80× Mem** |
| `multisig` `3of5_10sig` | **18.43M / 98.6k / 744** | 46.41M / 161.0k / 1,318 | **2.52× CPU · 1.63× Mem** |
| `amm_pool` `swap_16out` | **64.72M / 97.0k / 741** | 136.01M / 277.0k / 2,186 *(fused+Val: 133.54M / 256.4k / 2,055)* | **2.10× CPU · 2.86× Mem** *(fused+Val: 2.06× / 2.64×)* |
| `batch_payout` `16out (2,9,14)` | **13.41M / 27.9k / 221** | 46.71M / 138.5k / 1,074 *(tuned: 27.90M / 63.4k / 498)* | **3.48× CPU · 4.97× Mem** *(tuned: 2.08× / 2.27×)* |
| `governance` `voting` | **10.15M / 26.2k / 199** | 20.03M / 45.0k / 349 | **1.97× CPU · 1.72× Mem** |
| `governance` `certifying_deleg` | **3.31M / 17.9k / 140** | 11.48M / 38.4k / 300 | **3.47× CPU · 2.15× Mem** |
| `governance` `rewarding` | **9.99M / 27.2k / 206** | 18.64M / 46.5k / 358 | **1.87× CPU · 1.71× Mem** |
| `governance` `proposing_treasury` | **3.55M / 18.5k / 142** | 12.43M / 38.6k / 302 | **3.50× CPU · 2.08× Mem** |

- Gains come from combining **UPLC 1.2+ native casing** (`case` on `Data`/`List`/`Pair`/`Bool`, zero `unConstrData`/`ifThenElse`/`chooseList`/`delay` overhead) with **Nash compiler optimizations** (typed monomorphic `Core` IR with explicit `Sop` vs `Data` representation types, sparse 16-field `Tx` `Data` projection, peeled `let?` record field reuse, direct short-circuiting `assert` / `assert some ... by idx`, automatic horizontal `only`+`sum` query fusion with zero intermediate `constr` allocations, query LICM + per-element projection CSE, native `unBData`+`equalsByteString` / `unIData`+`equalsInteger` leaf comparisons, single-switch nested enum dispatch, and Slotted E-Graph CBV head-of-case reduction + closed-eclass CSE).



