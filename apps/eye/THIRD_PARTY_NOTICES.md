# Third-Party Notices and License Ledger (`apps/eye/`)

This file records every bundled third-party asset, clean-room pattern reference, and explicitly rejected source for `apps/eye/` (Phase 1.6 / M1.6). `apps/eye/` ships **zero runtime npm dependencies**, **zero CDN links**, and **zero hotlinked fonts or images**.

---

## 1. Bundled Asset (Shipped Unmodified)

### Source Serif 4 (Latin 400 subset)
- **File:** `apps/eye/assets/fonts/source-serif-4-latin-400.woff2` (`20,088` bytes, unmodified)
- **Source:** `@fontsource/source-serif-4@5.2.8` (`latin-400-normal.woff2`, packaged from Adobe `source-serif`)
- **SPDX License:** `OFL-1.1` (Reserved Font Name: `'Source'`)
- **Modification note:** Shipped unmodified to preserve Reserved Font Name compliance.
- **Usage:** Opt-in `PLAY` reading serif font toggle (default **OFF**).

```text
Copyright 2014 - 2023 Adobe (http://www.adobe.com/), with Reserved Font Name ‘Source’. All Rights Reserved. Source is a trademark of Adobe in the United States and/or other countries.

This Font Software is licensed under the SIL Open Font License, Version 1.1.

This license is copied below, and is also available with a FAQ at: http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by themselves.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the fonts or their derivatives.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

---

## 2. Clean-Room Pattern & Specification References (Zero Runtime Package Imports)

| Resource | SPDX License | Copyright / Attribution | Scope Used in `apps/eye/` |
| --- | --- | --- | --- |
| Lucide Icons | `ISC` (Feather-derived icons `MIT`) | Lucide Contributors / Cole Bemis (Feather) | Inline SVG icon geometry inspiration, harmonized to `stroke-width="1.5"` |
| Tabler Icons | `MIT` | Copyright (c) 2020-2026 Paweł Kuna | Inline SVG icon geometry reference (`stroke-width="1.5"`) |
| Iconoir | `MIT` | Copyright (c) 2021 Luca Burgio | Inline SVG icon geometry reference (`stroke-width="1.5"`) |
| Inter Variable | `OFL-1.1` (no RFN) | Rasmus Andersson / The Inter Project Authors | Typography token stack reference (local system fallback when font file not bundled) |
| JetBrains Mono | `OFL-1.1` (no RFN) | JetBrains s.r.o. | Monospace typography token stack reference (local system fallback when font file not bundled) |
| Magic UI (free components) | `MIT` (Pro excluded) | Magic UI Contributors | CSS skeleton shimmer / border-beam / timing pattern concepts (no React/Tailwind code) |
| Ionic Framework | `MIT` | Copyright (c) 2015-present Drifty Co. | Mobile haptic feedback pattern vocabulary (`tap`, `portal`, `blink`, `warn`) |
| Capacitor Haptics | `MIT` | Ionic / Drifty Co. | Impact/selection haptic duration conventions mapped to Web Vibration API |
| Motion (`motion.dev`) | `MIT` | Copyright (c) 2024 Motion B.V. | Velocity-preserving spring retargeting physics concept (hand-written TypeScript math) |
| react-spring | `MIT` | react-spring Contributors | Semi-implicit Euler spring settlement threshold concepts |
| `uixninja/tactile-glass-ui` | `MIT` | Copyright (c) 2026 uixNinja | Squircle superellipse SDF normal & optical refraction concept |
| `StarKnightt/liquid-glass` | `MIT` | StarKnightt Contributors | SVG `<feDisplacementMap>` progressive refraction architecture notes |
| Material 3 Motion Tokens | Reference only (docs) | Google LLC | Duration/easing tier reference noted inside `design-tokens.css` comments |

Note: No third-party source code files from the table above are copied verbatim into `apps/eye/src/`; all shaders, springs, FLIP transitions, fuzzy matching, dither generation, and DOM utilities are clean-room TypeScript/CSS/GLSL written directly for Zylo.

---

## 3. Explicitly Rejected Sources (Do NOT Port or Bundle)

- **Shadertoy default shaders (`CC-BY-NC-SA-3.0`)**: Rejected — non-commercial ShareAlike incompatible with Apache-2.0.
- **GSAP runtime (Standard "No Charge" License)**: Rejected — proprietary, non-OSI license.
- **Aceternity UI code**: Rejected — proprietary terms.
- **Animate UI / React Bits (`MIT` + Commons Clause)**: Rejected — non-OSI Commons Clause restriction.
- **Unlicensed repositories / snippets**: Rejected — no redistribution grant.
- **`@google/genai` / Genie 4 live world streaming**: Excluded — requires paid cloud streaming SDK.

---

## 4. Native Android Local AI Runtime (Linked via Gradle, Zero Bundled Weights)

The Android APK (`src-tauri/scripts/configure-android-project.mjs`) links Google's official LiteRT-LM runtime directly from Google Maven (`https://dl.google.com/dl/android/maven2`) so users can run their own `.litertlm` / `.task` model files on-device with zero external server required. **Zero model weights or story files are bundled in the APK.**

| Maven Artifact | Version | SPDX License | Purpose |
| --- | --- | --- | --- |
| `com.google.ai.edge.litertlm:litertlm-android` | `0.21.0` | `Apache-2.0` | Official on-device LLM inference engine (`liblitertlm_jni.so`, `libLiteRt.so`) |
| `com.google.ai.edge.litert:litert-ynnpack` | `2.5.0` | `Apache-2.0` | CPU delegate backend (transitive) |
| `com.google.ai.edge.litert:litert-gpu` | `2.5.0` | `Apache-2.0` | GPU OpenCL/GL accelerator (`libLiteRtClGlAccelerator.so`, transitive) |
| `com.google.code.gson:gson` | `2.14.0` | `Apache-2.0` | JSON serialization (transitive) |
| `org.jetbrains.kotlin:kotlin-reflect` | `2.4.0` | `Apache-2.0` | Kotlin reflection metadata support (transitive) |
| `org.jetbrains.kotlinx:kotlinx-coroutines-android` | `1.11.0` | `Apache-2.0` | Android coroutine runtime (transitive) |

All three native `arm64-v8a` shared objects (`liblitertlm_jni.so`, `libLiteRt.so`, `libLiteRtClGlAccelerator.so`) are empirically verified at `0x4000` (16 KB) ELF LOAD alignment.

