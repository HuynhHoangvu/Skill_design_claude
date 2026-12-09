---
name: pixel-spec-rebuild
description: Rebuild a pixel-perfect interactive page (WebGL/Three.js scene, canvas art, complex animated UI) from an extremely detailed written spec that gives exact values, formulas, asset URLs and a data table. Also use when the user wants a creative-dev/agency-style interactive page (scroll-driven WebGL, generative backgrounds, magnetic cursors) but has NOT supplied a detailed spec — references/creative-dev-techniques.md is a catalogue of the standard techniques to draw from. Trigger whenever the user pastes/uploads a long numbered spec describing a design to "recreate exactly", or asks for an "Awwwards-style"/portfolio-style interactive site.
---

# Rebuilding from a pixel-perfect spec

These specs are not mood boards — they are closer to a decompiled source. Every number in them (a hex color, a damping constant, a crop rectangle, a formula) was presumably measured off a real, running implementation. The job is literal reconstruction, not "inspired by." Treat your own creative judgment as the fallback for the gaps the spec leaves unstated, never as a reason to round off a number it does state.

## 1. Read the whole spec before writing any code

These documents are organized by subsystem (stack/loading, colors, DOM structure, data model, each interaction state, responsive rules, assets, acceptance checklist). Skim the whole thing first so you know how the pieces connect — e.g. a "state 2" section usually depends on constants defined in an earlier "layout" section. Writing code section-by-section without this pass causes rework when you discover state 3 needs a value state 1 already computed differently.

Build a short checklist from the spec's own structure (stack, data, each state/screen, responsive behavior, an acceptance list if given) and work through it in order — this doubles as your task list.

## 2. Transcribe data tables verbatim, in their own file

Specs like this often embed a large literal data table (product rows, asset crop rectangles, color tokens). Don't derive this data from a formula mentioned elsewhere in the spec unless the table itself is absent — when both a table and a generating formula are given, the table is the authoritative override (formulas are usually there to explain *how* the table was generated, for the cases you might need to extend it). Put this data in its own file (e.g. `products.js`, `data.json`) separate from logic, so it's easy to re-check row-by-row against the source document.

Double check counts: if the spec says "80 products" or "four sprite sheets," count your transcribed rows/entries before moving on.

## 3. Match formulas and named constants exactly

When the spec gives an explicit formula (easing curves, damping/spring math, noise functions, layout math with named constants like `s0`, `Rs`, `cy`), implement that formula directly rather than approximating it with a library default that "looks similar." A spec that specifies `smoothTime` critically-damped springs, a specific easing name (`easeInOutCubic`), or a marching-squares contour algorithm is telling you the actual runtime behavior — swapping in a CSS transition or a generic lerp will visibly drift from the target over time, even if a single frame looks right.

Keep every named constant from the spec as a named constant in your code (don't inline magic numbers) — this makes it tractable to go back and fix one value without hunting through the file, and it mirrors how these specs were probably themselves reverse-engineered from a real codebase's constants.

If you need a technique the spec references only by name (a specific easing, a noise function, a spring formula) and want to know the standard form, check `references/creative-dev-techniques.md` — it catalogues the common building blocks this genre of site is assembled from.

## 4. Structure the build to match the spec's own sections

For a multi-file artifact (HTML + JS + data), mirror the spec's section boundaries in your file boundaries where reasonable: markup structure → index.html, per-state logic → main.js, data table → its own data file. This keeps the diff between "what the spec says" and "what you built" easy to audit side by side later.

## 5. No detailed spec? Draw from the standard technique catalogue

Sometimes there's no reverse-engineered spec — the user just wants "a creative-dev/agency-style page" (scroll-driven WebGL scene, generative background, magnetic cursor, infinite grid, etc.) built from scratch. Read `references/creative-dev-techniques.md` first: it names the standard patterns this genre is built from (projection tricks for laying out items in 3D, critically-damped spring easing, procedural noise-based backgrounds, sprite atlases, scroll-as-state-machine) so you're assembling from known-good building blocks rather than inventing ad hoc animation code. Pick the techniques that fit the request, and say in your summary which ones you used and why — the user may want to swap one out.

## 6. Publish as a multi-file artifact

This kind of output — an interactive page with its own state, meant to be opened and iterated on — is an artifact, not a one-off file. After gathering/writing all the material, call the artifact tool's `list_types` (if available) to confirm whether a dedicated type fits; a generic hand-built interactive page is usually the right call here since it's not a slide deck/doc/sheet. Publish all files together (index.html entry point, any JS/data modules) in one call rather than iterating file-by-file in the chat.

## 7. Flag what you couldn't verify

Be upfront in your summary about which parts you matched from the text spec alone versus actually tested against a live reference, since you usually have no running original to diff against pixel-for-pixel. Call out anything likely to need a tuning pass once the user opens it (timing/feel constants, drag direction conventions, exact magnifier falloff) rather than implying the build is pixel-verified when it's spec-verified.
