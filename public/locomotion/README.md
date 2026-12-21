# Locomotion library (reusable)

Modules (no app-specific code):
- `humanoid.js`: clip decoding, sampling, blending, and `Retargeter` (canonical humanoid -> any rig via a bone map; `GENESIS8_MAP` included). Leaves the target skeleton, proportions and skin weights untouched.
- `locomotion.js`: `Locomotion` animator. It reads a movement controller's speed, local direction and air state. Gait blending (idle/walk/jog/sprint) is phase-synced, the 8-direction blend space is slotted by measured root-motion direction, and jump start/loop/land are included. Missing clips are reported, never synthesised.

Converting animation packs: `node tools/ual-convert.js <pack.glb> <pack_RM.glb> <outDir>`.
Originals and licence: `assets/quaternius/` (Quaternius Universal Animation Library [Standard], CC0 1.0).
If a pack with more directional clips (e.g. the Source/Pro edition) is converted into the same folder,
its Walk/Jog/Sprint/Run *_Loop clips fill the missing direction slots automatically.
