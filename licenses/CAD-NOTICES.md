# CAD dependencies and model assets

Replicad is distributed under the MIT license. The separate OpenCascade.js WASM
module shipped with replicad-opencascadejs 1.2.1 is LGPL-2.1-only. The upstream
source, build scripts, and dependency references are at
https://github.com/sgenoud/replicad/tree/main/packages/replicad-opencascadejs
and https://github.com/donalffons/opencascade.js. The module is loaded as a
replaceable dependency by Citadela's CAD utility process. The applicable
license documents are included in this directory.

KiCad 3D assets in src/assets/hardware-models are tessellated adaptations of
the KiCad Libraries team’s STEP models, licensed under CC BY-SA 4.0.
The pinned source URL for each asset is listed in
src/data/hardware-model-sources.json. The license text and attribution
are included with the assets.
