# Nash Language & Compiler Design Specification

**Nash** is a statically typed, chain-agnostic functional-constraint programming language that compiles directly to **Untyped Plutus Core (UPLC) 1.2+**.

It is designed around a single thesis: **keep the surface language small, declarative, and auditable, while pushing representation inference, multi-query fusion, and cost-model-guided optimization into the compiler.**

Nash is written in **Blood** and embeds [`packages/uplc`](packages/uplc/src/lib.blood) — our data-oriented, mainnet-exact UPLC virtual machine and dynamic `CostModel` — directly inside the compiler for compile-time evaluation, cost-weighted optimization, and high-speed in-process testing/fuzzing.

---

## 1. Core Principles

1. **UPLC 1.2+ Only**: Targets modern UPLC natively — SOP `constr`/`case`, native `case` on `Bool`/`Integer`/`List`/`Pair`/`Data`, native `Value` and `Array` builtins, `dropList`, bitwise ops, `expModInteger`, and full BLS12-381/crypto. Zero Plutus V1/V2 Scott-encoding baggage.
2. **Chain-Agnostic**: The compiler knows UPLC 1.2 and CBOR `Data` layouts, **not** any blockchain's ledger schema. Cardano Plutus V3/V4 ships out of the box as ordinary Nash-source modules under `cardano/*` (with zero compiler-special ledger hooks), and any custom UPLC chain or rollup can ship as an external `@author/package` receiving identical sparse `Data` projection and query fusion.
3. **Closed, Minimal Surface**: No higher-kinded types, no user-defined type classes, no manual Big (`Data`) vs little (`Native`) representation annotations. Whole-program monomorphization removes abstraction overhead invisibly.
4. **Deterministic Fail-Fast Semantics**: Inspired by *The Verse Calculus* (ICFP 2023), stripped of general backtracking. Failure is tracked by a single effect bit (`total` vs `fail`) and compiles straight to UPLC `(error)` at the top level — zero `Bool`/`Option` wrapper tax.
5. **ExBudget-First Compilation**: Combines demand-driven `Data` projection, vertical + horizontal query fusion (*Stream Fusion* ICFP 2007 / *The Long Way to Deforestation* ICFP 2024), and a **Slotted E-Graph** optimizer (*Slotted E-Graphs* PLDI 2025) extracting against the actual Plutus `CostModel`.
6. **Content-Addressed Internals**: Alpha-normalized (De Bruijn) semantic hashing drives incremental build/test caching, lockfile package pinning, cross-module e-graph deduplication, and compile-time cross-script hashing (`script_bytes`).

---

## 2. Project Layout, `nash.json`, & Module System

### 2.1 Project Configuration (`nash.json`), Vendoring (`packages/`), & `nash.lock`
A project has a root `nash.json`, a single `"src"` directory, committed vendored dependencies under `packages/<author>/<pkg>/`, and a provenance + hash-pinned `nash.lock`. There is **no** Aiken-style `lib/` vs `validators/` split.

```json
{
  "name": "@rvcas/dex",
  "version": "0.1.0",
  "src": "src",
  "optimize": "balanced",
  "dependencies": {
    "@acme/math": "v0.2.0",
    "@acme/local": "../local-lib"
  }
}
```

- `"src"` (default `"src"`) is the root of `~/`.
- `"optimize"` is `"balanced"` (default), `"budget"` (minimize CPU/Mem), or `"size"` (minimize Flat bytes).
- `"dependencies"` maps `@author/package` names to a Git ref/version shorthand (`"v0.2.0"`, `"main"`, or commit SHA — defaulting to `https://github.com/<author>/<pkg>.git`), a local path shorthand (`"../local-lib"`), or an object `{ "path", "git", "rev", "subdir", "version", "hash" }`. Bundled stdlib modules (including `cardano/*`) need no dependency entry.
- **Vendor-First & Strictly Offline Compilation**: `nash check`, `nash build`, `nash test`, and `nash fmt` **never** touch the network (enforced statically by Blood's effect system). They load dependencies strictly from disk (explicit `path`, `nash.lock` `path`, committed `packages/<author>/<pkg>/`, then `.nash/packages/<author>/<pkg>/`) and verify deterministic BLAKE2b-256 content hashes against `nash.lock`.
- **Audit-Clean Vendoring**: Only `nash pkg add` and `nash pkg update` fetch upstream Git/path sources. Vendoring strips everything except `nash.json`, top-level license/notice files (`LICENSE*`, `NOTICE`), and `<src>/**/*.nash` into `packages/<author>/<pkg>/` (no `.git/`, `examples/`, or junk) so dependency updates produce clean, line-by-line reviewable `git diff`s.
- **`nash.lock`**: Records both upstream provenance (`source`, `ref`, resolved 40-char Git commit `rev`, `subdir`, `version`, `path`) AND the deterministic BLAKE2b-256 hash across sorted `<src>/**/*.nash` files so CI and `nash pkg verify` catch any unintended or malicious hand-edit inside `packages/`.
- Every `script` declaration in the root package under `"src"` is implicitly public and compiled by `nash build`.

### 2.2 Files, Modules, & Visibility
- **A file is a module** (`*.nash`). There is no module header.
- Items are **private by default** unless marked `pub`. (`script` declarations are always public.)
- Package root is `<src>/mod.nash`. A directory's index is `dir/mod.nash` or a sibling `dir.nash` (Rust-style). There are no `./` relative paths and no `@/` alias.
- Every module in a package is importable by path; its `pub` items are its public API.

### 2.3 Imports Grammar
```ebnf
import        = [ 'pub' ] 'import' ( import_entry | '(' import_entry { ',' import_entry } [ ',' ] ')' ) ;
import_entry  = module_path [ 'as' lower_ident | '.' import_names ] ;
import_names  = '{' import_name { ',' import_name } [ ',' ] '}' | '*' ;
import_name   = ( lower_ident | upper_ident ) [ 'as' ( lower_ident | upper_ident ) ] ;
module_path   = raw_lower { '/' raw_lower }                        (* bundled standard library *)
              | '@' raw_lower '/' raw_lower { '/' raw_lower }      (* external package *)
              | '~' { '/' raw_lower } ;                            (* current package *)
```

Three **disjoint** roots with zero fallback between them:
1. **Bare paths** (`bytes`, `crypto/hash`, `crypto/bls12_381/g1`, `cardano/context`) — compiler-shipped stdlib (no dependency declaration).
2. **`~/`** (`~/models/user`, `~/pool.*`) — current package rooted at `"src"` (resolved locally inside each external package as well).
3. **`@author/package[/...]`** (`@acme/math`, `@acme/math/vec`) — external package (`@author/package` resolves to its root `mod.nash` and binds as `package`).

### 2.4 Namespaces, Paths, & Re-Exports
- All module namespaces are lowercase `snake_case`. Modules are **not** first-class record values.
- **Value members** use `.`: `bytes.length`, `array.map`, `users.find`.
- **Types and constructors** use `::`: `context::ScriptContext`, `ScriptInfo::Spending`, `Option::Some(x)`.
- **Re-exports** use `pub import`:
  ```nash
  pub import ~/leaf.{ helper }
  pub import ~/leaf.*
  pub import bytes as codec
  pub import @acme/math
  ```
- **Resolution & Conflict Rules**:
  - Ordinary and implicit imports never become exports automatically.
  - Re-exports preserve the original declaration/module identity and expose `pub` items only.
  - Conflicting explicit bindings are compile errors, independent of import order.
  - Repeated imports of the same identity are idempotent.
  - An explicit binding can shadow an implicit namespace; a lexical local can shadow a namespace inside its scope.
  - Two explicit imports, or an explicit import and a module-level declaration, cannot silently collide.
- **Formatting**:
  - Consecutive imports of the same visibility format as a sorted `import ( ... )` group with three sections: stdlib → local (`~`) → external (`@`), sorted by path (aliases do not affect sorting).
  - A single entry stays ungrouped. `pub import` and `import` stay separate and never cross declarations.
  - Attached comments move with entries; standalone notes become a stable preamble.
- **Initialization Order**: Dependencies evaluate compile-time `const` definitions before their importers in canonical module-identity order, independent of import declaration order.

```nash
import (
    bytes,
    cardano/address.{Address},
    cardano/context.{ScriptContext, ScriptInfo},
    crypto/hash,

    ~/models/pool,

    @acme/math.{Vec2},
)
```

---

## 3. Surface Language & Examples

Nash uses clean, indentation-based syntax (offside rule) with explicit `assert` and `let?` / `let!` / `let*` so every point that can abort a validator is visually unmistakable.

### 3.1 Example: Escrow (`O(1)` Indexed Witness + Zero-Copy `Data`)
```nash
import (
    cardano/address.{Credential, PubKeyHash},
    cardano/context.{ScriptContext, ScriptInfo},
    cardano/interval.{Bound},
)

type Escrow:
    seller:      PubKeyHash
    beneficiary: PubKeyHash
    price:       Int
    deadline:    Int

type Action:
    Claim(out_idx: Int)
    Cancel

script escrow(ctx: ScriptContext):
    let? ScriptInfo::Spending(_, Option::Some(raw_datum)) = ctx.info
    let? datum: Escrow = raw_datum
    let? action: Action = ctx.redeemer
    let tx = ctx.tx

    match action:
        Action::Claim(idx) ->
            assert datum.beneficiary in tx.signatories
            assert some out in tx.outputs by idx where
                out.address.payment == Credential::PubKey(datum.seller) and
                out.value[#"", #""] >= datum.price

        Action::Cancel ->
            assert datum.seller in tx.signatories
            let? Bound::Finite(now) = tx.valid_range.lower.bound
            assert now >= datum.deadline
```

### 3.2 Example: DEX Pool (Horizontal Multi-Query Fusion + `only` + Native `Value`)
```nash
import (
    cardano/address.{Address},
    cardano/assets.{PolicyId},
    cardano/context.{ScriptContext, ScriptInfo},
    cardano/transaction.{OutputDatum},
)

type Pool:
    nft_policy: PolicyId
    fee_bps:    Int
    treasury:   Address

type PoolAction:
    Swap(in_idx: Int)
    Close

fn min_fee(in_val: Value, out_val: Value, bps: Int) -> Int:
    let delta = in_val[#"", #""] - out_val[#"", #""]
    (delta * bps) / 10_000

script pool(ctx: ScriptContext):
    let? ScriptInfo::Spending(own_ref, Option::Some(raw_datum)) = ctx.info
    let? datum: Pool = raw_datum
    let? action: PoolAction = ctx.redeemer
    let tx = ctx.tx

    match action:
        PoolAction::Swap(in_idx) ->
            let? own_in = tx.inputs[in_idx] where own_in.ref == own_ref

            let? own_out = only out in tx.outputs where
                out.address == own_in.output.address and
                out.value[datum.nft_policy, #""] == 1

            -- Horizontally fused with `only` above into ONE `case` traversal of `tx.outputs`
            let fee_paid = sum out.value[#"", #""]
                for out in tx.outputs
                where out.address == datum.treasury

            let? OutputDatum::InlineDatum(next_raw) = own_out.datum
            let? next: Pool = next_raw
            assert next == datum
            assert fee_paid >= min_fee(own_in.output.value, own_out.value, datum.fee_bps)

        PoolAction::Close ->
            assert tx.mint[datum.nft_policy, #""] == -1
```

### 3.3 Parameterized Scripts & Compile-Time Cross-Script Hashing
Parameterized scripts take their on-chain parameters as flat leading arguments before the runtime context argument:
```nash
script vault(owner: PubKeyHash, ctx: ScriptContext):
    assert owner in ctx.tx.signatories
```

Multi-validator protocols reference another script's compiled Flat bytes at compile time via `script_bytes(...)`, which folds on Nash's embedded UPLC VM into a literal constant (0 runtime ExBudget, static cycle detection):
```nash
import (
    crypto/hash,

    ~/pool,
)

const POOL_HASH: Bytes = hash.blake2b_224(#03 ++ script_bytes(pool.pool))
```

### 3.4 Expressions, Operators, Pipe, & Partial Application
- **Bindings**:
  - `let pat = expr` — total, irrefutable binding (valid everywhere).
  - `let? pat = expr` — shallow / lazy checked failable binding: refutable pattern match, typed `Data` decode (`let? d: Pool = raw`), witness query (`some`/`only`), indexed lookup (`xs[i]`), or calling a `fn?`. Only valid inside `fn?`, `script`, or a local recovery (`holds`/`opt`/`else`).
  - `let! pat = expr` — trusted / unchecked failable binding (`let! d: Pool = raw`): skips upfront outer tag/layout/arity checks for zero-copy `RawData` when provenance is already established. Only valid inside `fn?`, `script`, or a local recovery.
  - `let* pat = expr` — strict / deep recursive failable binding (`let* d: Pool = raw`): validates every field recursively (including unread fields and cyclic types) in one pass. Only valid inside `fn?`, `script`, or a local recovery.
- **Assertions**:
  - `assert expr` — aborts to `(error)` if `expr` is `false` (or fails). Optional custom trace label: `assert expr ? "insufficient fee"`.
  - Discarded non-`Unit` expressions are **always** a compile error.
- **Failure fallback**: `expr1 else expr2` evaluates `expr1`; if it fails, evaluates `expr2` (strictly deterministic, left-to-right, no backtracking).
- **Boolean operators**: `and`, `or`, `not` (short-circuiting).
- **Arithmetic**: `+`, `-`, `*`, `/`, `%` on arbitrary-precision `Int`. `/` and `%` truncate toward zero (`quotientInteger` / `remainderInteger`); floored division is `int.div` / `int.mod`.
- **Comparison & Membership**: `==`, `!=`, `<`, `<=`, `>`, `>=`, `x in xs`.
- **Concatenation & Literals**: `a ++ b` (`Bytes`, `String`, `List<T>`); hex bytes `#dead_beef`, UTF-8 bytes `#"hello"`, empty bytes `#""`.
- **Native `Value` operators**: `v[policy, token]` (`lookupCoin`, total, returns `0` if absent), `v + w` (`unionValue`), `k * v` (`scaleValue`), `v >= w` (`valueContains`).
- **Pipe operator (`|>`, pipe-to-last with `_` override)**:
  - `x |> f` → `f(x)`
  - `x |> f(a, b)` → `f(a, b, x)`
  - `x |> f(a, _, b)` → `f(a, x, b)`
- **Lambdas & Partial Application**:
  - Arrow lambdas: `x -> x + 1`, `(a, b) -> a + b`.
  - **No implicit auto-currying** on regular `f(a, b)` calls (clean arity errors, no accidental closures).
  - **Explicit `_` hole partial application**: `value.scale(2, _)`, `bytes.slice(0, 28, _)` — works for any argument position and inlines away under monomorphization.
- **General Recursion**: Supported on `fn` and `fn?` (direct and mutual). Direct self-recursion compiles to bare UPLC self-application `(λf. f f) (λf x. ...)` with zero `delay`/`force` Z-combinator overhead.

---

## 4. Type System & 1-Bit Failure Effect

### 4.1 Types
- **Built-in primitives**: `Int`, `Bytes`, `Bool`, `String`, `Data`, `Unit`.
- **UPLC 1.2 native types**: `Value`, `Array<T>`, `List<T>`, `Pair<A, B>`, `Option<T>` (`Option::Some(v)`, `Option::None`), plus BLS types in `crypto/bls12_381` (`G1`, `G2`, `MlResult`).
- **User-defined types**:
  - Records (`type Escrow: ...`)
  - Sum enums (`type Action: ...`)
  - Zero-cost distinct newtypes (`type PolicyId = distinct Bytes`), unwrapped by pattern (`let PolicyId(raw) = id`)
  - Lightweight parametric generics (`type Box<T>: value: T`) — monomorphized whole-program: each function body is compiled once per set of concrete type arguments. Inside a generic body a type parameter is opaque; recursion that needs ever larger type arguments is a compile error.
  - Recursive types must go through a record or an enum.
- **No HKTs, no user-defined type classes**: Structural `==`, ordering, and `Data` encoding/decoding are compiler-provided, for every type that contains no function.

### 4.2 1-Bit Failure Effect (`total` vs `fail`)
Every function and expression has a 1-bit effect:
- `fn name(...) -> T` — **total** (cannot invoke `assert`, `let?`, `let!`, `let*`, `fail`, or failable builtins without handling failure).
- `fn? name(...) -> T` — **failable** (may yield `T` or abort).
- `script name(...)` — top-level failable entry point returning `Unit` (success = `()`, failure = UPLC `(error)`).
- **Effect subtyping**: `total <: fail` (a `fn(A) -> B` can always be passed where a `fn?(A) -> B` is expected, never the reverse). Function types nested inside another type must match exactly.
- **Lambdas** carry the effect of their own body, so a total `fn` may create or return a `fn?`. A stdlib call is failable when a callback passed to it is.
- **`match`** in a total `fn` must be exhaustive (guarded arms do not count). In a failable context an unmatched value is a failure. A plain `let` pattern must always be irrefutable.
- **Bridging `fail` → `total`**:
  - `holds(expr)` → `Bool` (whether `expr` succeeded)
  - `opt(expr)` → `Option<T>` (`Some(v)` on success, `None` on failure)
  - `expr else fallback` → `T` (total if `fallback` is total)

**Compilation (Two-Continuation CPS)**:
- At the top level of a `script`, the failure continuation is statically `k_fail = (error)` — so straight-line `assert` and `let?` incur **zero** CPS or wrapper overhead.
- Inside `else`, `holds`, or `opt`, a local `k_fail` continuation handles recovery without ever allocating `Option` or `Bool` intermediates.

---

## 5. CBOR `Data` Encoding & Provenance-Driven Decoding

### 5.1 Canonical Default Encoding
| Nash Type | CBOR `Data` Representation |
| :--- | :--- |
| `Int` | `I(n)` |
| `Bytes` | `B(bs)` |
| `Bool` | `Constr(0, [])` (`false`), `Constr(1, [])` (`true`) |
| `List<T>` | `List([d0, d1, ...])` |
| `Pair<A, B>` | `Constr(0, [da, db])` (or raw `Pair<Data, Data>` inside `Map`) |
| `Value` | `valueData(v)` (`Map [PolicyId -> Map [TokenName -> Int]]`) |
| Record `type R:` | `Constr(0, [f0, f1, ...])` in field order |
| Enum `type E:` | `Constr(tag, [f0, ...])` with `tag = 0, 1, 2, ...` |
| `distinct` newtype | Identical to underlying type |

Optional layout attributes for custom on-chain protocols:
- `@list` — record encodes as bare `List [f0, f1, ...]`.
- `@map` — record encodes as `Map [(B("field"), val), ...]`.
- `@transparent` — single-field record/wrapper encodes directly as its inner field.

### 5.2 Provenance-Driven Decoding (`let`, `let!`, `let?`, `let*`)
Trust is a property of **provenance at the decode site**, not the type's schema. The same type `PoolDatum` can be deeply validated once at creation or in a withdraw-zero coordinator, and trusted zero-copy in downstream spending scripts once the NFT or withdrawal presence is verified:

- **`let x = e`** — **total**: never fails; allowed everywhere including pure `fn`.
- **`let! d: PoolDatum = raw`** — **trusted / unchecked** (failable context only): elides upfront tag/layout/arity checks (0 extra instructions, zero-copy `RawData`).
- **`let? d: PoolDatum = raw`** — **shallow / lazy checked** (failable context only, default): validates the outer constructor tag / layout and exact field arity, skipping unread fields; CPS-safe inside `holds` / `opt` / `else`.
- **`let* d: PoolDatum = raw`** — **deep / recursive checked** (failable context only): single-pass recursive validation of every field (including unread fields and cyclic types via UPLC fixpoints); CPS-safe inside `holds` / `opt` / `else`.
- **`data.is_valid(d) -> Bool`** — pure total predicate for composable checks (`assert data.is_valid(d)`, `if data.is_valid(d): ...`, queries, and tests).

Ledger-constructed `script` parameters (e.g. `ctx: ScriptContext`) enter directly as zero-copy `RawData` without going through `let?`, while untrusted payloads inside `ctx` (`ctx.redeemer`, `InlineDatum(raw)`, `tx.datums`) remain typed as `Data` until explicitly decoded.

---

## 6. First-Class Queries & Fusion (`Scan` IR)

### 6.1 Query Forms
Failable witness & quantifier queries:
- `some x in xs [by idx] where P` — returns first matching `x` (fails if none; `by idx` is $O(1)$).
- `only x in xs where P` — returns the **unique** matching `x` (fails if `0` or `>= 2` match — prevents double-satisfaction / output splitting).
- `all x in xs: P` — asserts `P` for every element, short-circuiting straight to `(error)` on first failure.
- `none x in xs where P` — asserts `not P` for every element, short-circuiting on first match.
- `xs[idx] [where P]` — $O(1)$ indexed element access with optional inline guard.

Total aggregate queries:
- `sum expr for x in xs [where P]` → `Int`
- `count x in xs [where P]` → `Int`
- `fold init with acc, x in xs [where P]: step` → `Acc`

### 6.2 Fusion & Cost-Driven Lowering
1. **Vertical fusion**: Chained `list.filter |> list.map |> sum` and nested queries fuse into a single UPLC 1.2 `case xs [cons, nil]` traversal with zero intermediate lists.
2. **Horizontal fusion (Multi-Query Tupling)**: Independent scans over the same immutable collection (e.g. `only` + `sum` + `all` over `tx.outputs`) fuse into **one single `case` pass** with tupled unboxed state, decoding shared fields (like `out.address` and `out.value`) at most once per element.
3. **Indexed access optimization (Cost-Driven `listToArray` Hoisting)**: Single `by idx` / `xs[i]` lookups emit `dropList idx xs |> case`. When multiple (`>= 2`) dynamic indexed lookups target the same immutable list in a block or function, the compiler queries Plutus V4's `CostModel` under the active `OptimizeProfile` (`budget | balanced | size`) and automatically hoists `listToArray(xs)` (plus `lengthOfArray` bounds checks in CPS mode) + `indexArray`, preserving `DataElemList` element representations and reporting `hoisted_arrays` stats.
4. **Smart-Contract Query Lints**: Non-fatal `biopsy` compiler warnings (`nash::lint::some_continuing_output` for double-satisfaction risks when using `some` on continuing outputs, suggesting `only`; and `nash::lint::linear_scan_indexable` for `O(N)` `some` scans over transaction collections inside `script`s / script-reachable `fn?`s, suggesting `by idx` or `xs[idx] where P`) run on root-package modules during `nash check`, `nash build`, and `nash test`.

---

## 7. Bundled Standard Library

All bundled modules use a uniform **data-last** argument order (matching `|>` pipe-to-last) and inline directly to UPLC 1.2 builtins with zero wrapper overhead.

**Implicit Prelude**: `Int`, `Bytes`, `Bool`, `String`, `Data`, `Unit`, `Value`, `List<T>`, `Array<T>`, `Pair<A, B>`, `Map<K, V>`, `Option<T>`, `holds`, `opt`, `fail`, `script_bytes`.

| Module | Contents (UPLC 1.2 Builtins & Bundled Nash Sources) |
| :--- | :--- |
| `int` | `div`, `mod` (floored), `quot`, `rem` (truncated), `exp_mod`, `abs`, `min`, `max`, `to_bytes_be` / `le` |
| `bytes` | `length`, `cons`, `slice(start, len, bs)`, `index(i, bs)`, `append`, `to_int_be` / `le`, `from_int_be` / `le`, `to_utf8`, `from_utf8` |
| `bytes/bits` | `and`, `or`, `xor`, `complement`, `read_bit`, `write_bits`, `replicate`, `shift`, `rotate`, `count_set_bits`, `find_first_set_bit` |
| `string` | `append`, `to_bytes`, `from_bytes` |
| `list` | `head`, `tail`, `cons`, `is_empty`, `drop(n, xs)`, `take(n, xs)`, `length`, `map`, `filter`, `foldl`, `foldr`, `reverse`, `concat`, `zip` |
| `array` | `from_list`, `length`, `index(i, arr)`, `multi_index(idxs, arr)`, `map`, `foldl` |
| `pair` | `fst`, `snd`, `swap`, `map_fst`, `map_snd` (all 1-step UPLC 1.2 `case`) |
| `map` | `empty`, `is_empty`, `insert(k, v, m)`, `get(k, m)`, `has(k, m)`, `length`, `keys`, `values`, `to_data`, `from_data` |
| `value` | `empty`, `coin(p, t, n)`, `lookup(p, t, v)`, `insert(p, t, n, v)`, `union`, `contains`, `scale(k, v)`, `sub`, `to_data`, `from_data`, `policies`, `asset_count`, `keep_policies`, `drop_policies` |
| `data` | `to_data`, `is_valid`, `serialise`, `equals`, `constr`, `map`, `list`, `int`, `bytes`, `un_constr`, `un_map`, `un_list`, `un_int`, `un_bytes` |
| `crypto` | Re-exports `crypto/hash.*` and `crypto/sig.*` |
| `crypto/hash` | `blake2b_256`, `blake2b_224`, `sha2_256`, `sha3_256`, `keccak_256`, `ripemd_160` |
| `crypto/sig` | `verify_ed25519`, `verify_ecdsa_secp256k1`, `verify_schnorr_secp256k1` |
| `crypto/bls12_381` | `MlResult`, `miller_loop`, `mul_ml_result`, `final_verify` |
| `crypto/bls12_381/g1` | `G1`, `add`, `neg`, `scale`, `msm`, `compress`, `uncompress`, `hash_to_group`, `equal` |
| `crypto/bls12_381/g2` | `G2`, `add`, `neg`, `scale`, `msm`, `compress`, `uncompress`, `hash_to_group`, `equal` |
| `option` | `is_some`, `is_none`, `unwrap`, `unwrap_or`, `map`, `and_then`, `filter`, `or_else`, `to_list` |
| `debug` | `trace(msg, val)` (stripped in `--release`), `trace_always(msg, val)` |
| `cardano`, `cardano/*` | Ordinary bundled Nash-source Plutus V3/V4 ledger types & helpers: `cardano` (umbrella re-export), `cardano/address`, `cardano/assets`, `cardano/certificate`, `cardano/context`, `cardano/governance`, `cardano/interval`, `cardano/mock`, `cardano/transaction` |

---

## 8. Compiler Architecture (in Blood)

```mermaid
flowchart TD
    A["Surface .nash Sources + nash.json"] --> B["Stage 1: Frontend (Lexer, Parser, HM Type + 1-Bit Effect Check)"]
    B --> C["Stage 2: Monomorphization to Typed Core IR (lower.blood -> core.blood)"]
    C --> D["Stage 3: Core Optimizer & Sound Representation Lattice (core_opt.blood)"]
    D --> E["Stage 4: Strict Core IR Verifier (verify_core, nash::core::verify)"]
    E --> F["Stage 5: UPLC 1.2 Emission + 2-Cont CPS (emit_uplc.blood)"]
    F --> G["Stage 6: Slotted E-Graph Optimizer + CostModel Extraction (opt.blood / egraph.blood)"]
    G --> H["Compile-Time script_bytes DAG + Flat Encoder + ContentStore"]
```

### 8.1 Typed Monomorphic Core IR (`core.blood`, `lower.blood`)
[`packages/nash/src/core.blood`](packages/nash/src/core.blood) defines a flat columnar (`@derive(Copy, std.SoA)`) monomorphic IR with shared side buffers (`{off, n}` slices in `kids`, `arms`, `strs`, `ints`, and byte pools). Unlike the surface `Ty`, **`CoreTy` makes UPLC representation explicit in every value, binding, field projection, and function signature**:
- **Primitives**: `Int`, `Bytes`, `String`, `Bool`, `Unit`, `Data`, `Value`, `BlsG1`, `BlsG2`, `BlsMl`.
- **User records/enums**: explicit `Sop(did, args)` vs `DataRepr(did, args)` (respecting `@constr`, `@list`, `@map`, and `@transparent` layouts).
- **Containers**: `Option(Sop|Data, T)`, `Pair(Sop|Data|DataPair, A, B)`, `List(Native|DataElem|DataPair, T)`, `Map(K, V)`, `Array(Native|DataElem, T)`.
- **First-class functions**: `Fn { params: [CoreTy], ret: CoreTy, failable: bool }`, where every parameter and return preserves its exact `Sop` vs `Data` representation (preventing silent eager decodes at indirect calls).
- **Explicit representation & effect nodes**: `CK_ENCODE` (`Sop -> Data`, total), `CK_DECODE` (`Data -> Sop`, explicit `DK_OUTER` / `DK_TRUST_TYPED` / `DK_FULL`), `CK_PROJECT_DATA` (lazy sibling-skipping field read on `Data`) vs `CK_PROJECT_SOP`, `CK_VALIDATE` (`let?` / `let!` / `let*` / `data.is_valid`), `CK_QUERY`, `CK_HOIST_ARRAY`, `CK_INDEX_HOISTED`, `CK_ASSERT`, `CK_ASSERT_SOME_BY_IDX`, `CK_HOLDS`, `CK_OPT`, `CK_FALLBACK`, `CK_PROF_SPAN`, and `CK_SCRIPT_BYTES`.

[`packages/nash/src/lower.blood`](packages/nash/src/lower.blood) monomorphizes each entry `script`, `test`, or `fuzz` and its reachable helpers from `CheckedProgram` into a self-contained `CoreProgram` (concretizing generic type parameters in both nodes and `CorePat` metadata and rejecting non-regular growing recursive types).

### 8.2 Sound `Sop <= Data` Lattice, Core Passes (`core_opt.blood`), & `verify_core`
[`packages/nash/src/core_opt.blood`](packages/nash/src/core_opt.blood) runs whole-program optimization and representation inference strictly before UPLC emission:
1. **`pass_inline_and_ho_spec`**: Beta-reduction and small-function / higher-order inlining (e.g. `apply(x -> x.price < 10, o)` reduces away without indirect dispatch).
2. **`pass_repr_analysis`**: Fixed-point monotone upward propagation over the **`Sop <= Data` lattice**:
   - `Sop(T) -> Data(T)` (`CK_ENCODE`) is **total** and always sound.
   - `Data(T) -> Sop(T)` (`CK_DECODE(DK_FULL)`) is **partial** and never inserted silently on `let!` / `let?` values with unread or unvalidated fields.
   - Whenever `Sop(T)` and `Data(T)` meet at a join (`if`/`match`, list literal, closure parameter, or `let f = if ...`), the join moves upward to **`Data(T)`** (`Encode` the `Sop` side), keeping non-inlined dynamic closures lazy (`fn(Data(Order)) -> Bool`) while leaving pure local values as zero-overhead `Sop`.
   - Materialization rewrites `CK_PROJECT_SOP` on promoted `DataRepr` values to `CK_PROJECT_DATA`, inserts total `CK_ENCODE` boundaries, decodes `CTY_DATA` outer containers for stdlib calls, and keeps non-encodable types containing `Array` in `Sop`.
3. **`pass_fuse_queries`**: Horizontal `only + sum/count` query fusion (disabled under `--profile` so both queries keep separate ExBudget spans).
4. **`pass_assert_shortcuts`**: Direct short-circuiting `assert A and B`, `assert not X`, and `assert some ... by idx where P`.
5. **`pass_hoist_lists`**: Cost-model-driven `listToArray` / bare `unListData` hoisting gated by `--no-opt` (`opts.enable_egraph`) and lexical scope tracking.
6. **`pass_cleanup`**: `Encode(Decode(x))` and constructor/projection simplifications.

Before UPLC emission, **`verify_core`** ([`packages/nash/src/core.blood`](packages/nash/src/core.blood)) strictly validates every `script`, `test`, and `fuzz` `CoreProgram`: scoping, arities, branch/arm agreement, `CK_ENCODE`/`CK_DECODE` legality, pattern bindings, non-regular script parameters, and exact `Sop` vs `Data` match on every operand, call argument, and projection — returning `nash::core::verify` on any mismatch.

### 8.3 UPLC Emission (`emit_uplc.blood`) & Slotted E-Graph Optimizer (`opt.blood`, `egraph.blood`)
[`packages/nash/src/emit_uplc.blood`](packages/nash/src/emit_uplc.blood) lowers verified `Core` directly to `uplc.ProgramAst` + `uplc.VmArena`: peeled `let?` record fields (`1..=6` direct `case_list` peeling, `> 6` field-list reuse), two-continuation CPS for failable code (including `value` precondition guards), single-switch nested enum dispatch, `unIData`/`unBData` scalar leaf comparisons, dev vs release trace stripping, `--profile` constraint spans (`VmArena.profile_traces`), and compile-time `script_bytes` DAG folding (propagating any dependency `CompileError`).

The emitted UPLC term then feeds into the **Slotted E-Graph Optimizer** ([PLDI 2025]):
- Native bound-variable slots handle alpha-equivalence and capture-avoiding substitution cleanly for lambda terms.
- Unified rewrite set: safe CBV beta/eta reduction, **exact CBV head-of-case reduction** (`(λb. case b brs...) arg -> case arg brs...` when `b` is unused in every branch), `case`-of-`constr`/`case`/`const`, `Data`↔`Native` cancellations (`unIData(iData(x)) == x`, `equalsData(iData(x), iData(y)) == equalsInteger(x, y)`), CSE/`let`-hoisting, dead-binding elimination, and **cross-module alpha-equivalent subterm deduplication**.
- **Cost-Model-Guided Extraction**: Queries [`packages/uplc/src/budget.blood`](packages/uplc/src/budget.blood) directly with three profiles:
  - `balanced`: weighted `(cpu, mem, flat_bytes)`
  - `budget`: minimize ExUnits (aggressive inlining, fusion, specialization)
  - `size`: minimize Flat script bytes (aggressive `let`-sharing and deduplication)
- **Data-Oriented Compiler Storage (`@derive(Copy, std.SoA)`)**:
  - E-nodes, e-classes, union-find parents, and open-addressing hash-cons entries live in native Blood `@derive(Copy, std.SoA)` containers ([`packages/nash/src/egraph.blood`](packages/nash/src/egraph.blood)); `AppliedId` is a `Copy` `{id, map}` pair referencing an interned `SlotMap` word pool with memoized compose/invert/sort; `Constr`/`Case` kids share one flat side buffer (`{off, n}` slices); hash-consing uses injective `u32` word keys + `u64` FNV-1a probing with O(1) generation clear; extraction flattens node costs/children into CSR and runs topological DAG use-count passes.
  - [`TypeArena`](packages/nash/src/types.blood) stores `@derive(Copy, std.SoA)` `TyNode` records with a shared `args` side buffer, hash-consed compound types, a `has_var` column (skipping ground subtrees in `instantiate_ty`), and CSR script/fuzz param tables; the typechecker uses a single flat scope stack and hashed `(module, name)` indexes ([`packages/nash/src/typecheck.blood`](packages/nash/src/typecheck.blood)); CLI invocations typecheck once and share one `CoreSession` across scripts, tests, and fuzzes.

### 8.4 Content-Addressable Hashing & Local Store
1. **Incremental Build & Test Cache**: Alpha-normalized Core IR hashes make comments, formatting, and local renames zero-cost no-ops for both `nash build` and `nash test`, and enable audit checks proving zero semantic diff.
2. **E-Graph Deduplication**: Hash-consed e-classes automatically share alpha-equivalent subterms across modules.
3. **Compile-Time `script_bytes`**: Scripts form a compile-time DAG; dependencies compile first and fold directly into literal constants via `packages/uplc`.
4. **Storage Layout**:
   - `packages/<author>/<pkg>/` (committed, audit-clean vendored tree): contains ONLY `nash.json`, license/notice files, and `<src>/**/*.nash` so every upgrade is reviewable line-by-line in `git diff` and builds stay 100% offline.
   - `nash.lock` (committed canonical JSON): pins `@author/pkg` upstream provenance (`source`, `ref`, 40-char `rev`, `subdir`, `path`) AND deterministic BLAKE2b-256 source hashes for tamper detection and reproducible builds.
   - `.nash/store.db` (gitignored local/CI store, built on Blood's pure-Blood `bsqlite` package): atomic, crash-safe storage for `(core_hash, profile, release_flag)` artifacts, LRU eviction, and historical `nash test` CPU/Mem/size deltas — zero C dependencies and WASM-compatible.

### 8.5 Dev vs Release Traces
- **Dev / Test**: Every `assert`, `let?`, `let!`, and `let*` automatically emits `file:line: <expr> failed` (or custom `? "msg"` label) via UPLC `trace` before `(error)`.
- **Release**: All automatic traces and `debug.trace` calls strip cleanly to bare `(error)` with zero ExBudget or script-size tax.

---

## 9. Testing, `@budget`, Profiling, & Fuzzing

Powered directly by [`packages/uplc`](packages/uplc/src/lib.blood) (~300 µs/script geomean, 0 CPU/Mem diffs vs Haskell Plutus 1.73):

```nash
@budget(cpu: 80_000_000, mem: 250_000, size: 1200)
test "swap stays under budget":
    let ctx = mock_swap_ctx(500_000)
    assert holds(pool(ctx))

fuzz "escrow rejects unsigned spends" (datum: Escrow, action: Action, tx: Tx):
    assume not (datum.beneficiary in tx.signatories)
    assume not (datum.seller in tx.signatories)
    assert not holds(escrow(mk_ctx(datum, action, tx)))
```

- `nash test` enforces `@budget(cpu, mem, size)` assertions in CI.
- `nash test --profile` instruments `assert`, `let?` / `let!` / `let*`, and queries (`some`, `only`, `all`, `none`, `sum`, `count`, `fold`, fused groups, `xs[i]`) using opt-in zero-hot-path-overhead `BI_TRACE` timestamps on `packages/uplc`, subtracting trace overhead and reporting per-constraint hits, self/total CPU & Mem percentages (including inside `script`s called via `holds(...)`).
- `fuzz` derives type-driven generators and automatic shrinking directly from Nash types, executing thousands of real UPLC evaluations per second in-process.

### CLI Surface
Global flags: `-q`/`--quiet`, `-v`/`--verbose`, `--format <auto|graphical|rgb|plain|ascii|narratable|json|compact>`.

- `nash new <path|@author/pkg> [--name @author/pkg] [--lib]` *(offline)*
- `nash init [path] [--name @author/pkg] [--lib]` *(offline)*
- `nash check <path> [--release] [--semantic-hash] [-O|--optimize balanced|budget|size] [--no-opt]` *(offline)*
- `nash build <path> [--release] [-O|--optimize balanced|budget|size] [--no-opt] [--no-cache]` *(offline)*
- `nash test <path> [-k|--filter TEXT]... [--exact] [--list] [--release] [-O|--optimize balanced|budget|size] [--no-opt] [--no-cache] [--fuzz-runs N] [--seed S] [--profile]` *(offline)*
- `nash fmt <path> [--check]` *(offline)*
- `nash pkg add <@author/pkg[@ref]> [-C|--project DIR] [--git URL] [--rev REF] [--path DIR] [--subdir DIR]`
- `nash pkg update [@author/pkg] [-C|--project DIR] [--rev REF]`
- `nash pkg prune [-C|--project DIR]` *(offline)*
- `nash pkg verify [-C|--project DIR]` *(offline)*
- `nash pkg lock [-C|--project DIR]` *(offline)*

*Planned CLI extension*: `nash build --blueprint` (CIP-57 Plutus blueprint JSON).

---

## 10. Implementation Status & Remaining Roadmap

- **Milestone 1 — Frontend & Vertical Slice (Shipped)**: `nash.json`, `nash.lock`, external `@author/package` loader, module resolver, indent-aware lexer/parser, HM type + 1-bit effect checker with generic user types and bidirectional lambda inference, UPLC 1.2 codegen (native `case`, `Value`, `Array`, self-app `fix`, all bundled stdlib modules including `cardano/*`), `nash test` running in-process on `packages/uplc`.
- **Milestone 2 — Typed Core IR, Query & Representation Engine (Shipped)**: Flat SoA monomorphic `Core` IR ([`core.blood`](packages/nash/src/core.blood), [`lower.blood`](packages/nash/src/lower.blood), [`core_opt.blood`](packages/nash/src/core_opt.blood), [`emit_uplc.blood`](packages/nash/src/emit_uplc.blood)) with explicit `Sop` vs `Data` `CoreTy`, HO inlining/specialization, sound `Sop <= Data` fixed-point representation inference (lazy dynamic closures & upward joins), strict `verify_core` (`nash::core::verify`), first-class queries (`some`, `only`, `all`, `none`, `sum`, `count`, `fold`, `by idx`, `xs[i] where P`), vertical + horizontal fusion, cost-driven `listToArray` + `indexArray` hoisting, provenance-driven `let` / `let!` / `let?` / `let*` + `data.is_valid`, and `@list` / `@map` / `@transparent` codecs.
- **Milestone 3 — Slotted E-Graph & Content Addressing (Shipped)**: Slotted E-Graph optimizer with exact CBV head-of-case reduction and `CostModel`-weighted extraction (`balanced | budget | size`), semantic BLAKE2b-256 IR hashing, pure-Blood `bsqlite` `.nash/store.db` caching & delta tracking, `script_bytes` compile-time DAG, `nash fmt [--check]`.
- **Milestone 4 — DX, Fuzzing, & Ecosystem (Mostly Shipped)**:
  - **Shipped**: Project scaffolding (`nash new` / `nash init` with validator & `--lib` templates, offline), vendor-first smart-contract package manager (`packages/<author>/<pkg>/` + provenance/hash-pinned `nash.lock` + `nash pkg {add, update, prune, verify, lock}` with 100% offline compilation), `@budget(cpu, mem, size)`, per-constraint `nash test --profile` ExBudget attribution (with zero-hot-path-overhead `VmArena.profile_traces`), smart-contract query lints (`nash::lint::some_continuing_output`, `nash::lint::linear_scan_indexable`), type-driven `fuzz` with deterministic `--seed` and automatic shrinking (including generic user types), bundled `cardano/*` Conway/Plutus V4 ledger types (verified 100% wire-compatible with `aiken-lang/stdlib v4.0.0`), 5 runnable example projects (`examples/escrow`, `multisig`, `vesting`, `dex`, `governance`), and head-to-head ExBudget & Flat-size benchmarks against Aiken `v1.1.24` (see [`README.md`](README.md)).
  - **Planned**: CIP-57 `--blueprint` output (`plutus.json`) and optional Plinth comparison benchmarks.
