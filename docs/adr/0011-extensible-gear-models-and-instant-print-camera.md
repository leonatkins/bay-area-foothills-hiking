# 0011: Extensible Diegetic Gear Models & Fully Featured Instant-Print Camera

Every equippable Trail gear slot (**Camera**, **Watch**, **Binoculars**, **Headlamp**, **Compass**, **Backpack**) is architected as a data-driven, swappable **Gear Model** rather than a hardcoded singleton, keeping the system open for players to acquire and equip additional real-world makes and variants in the future.

The starter **Camera** model is a face-held instant-print film camera: raising it brings the optical viewfinder to the player's eye, every physical dial/switch/mode present on that camera body is functional, and taking a shot mechanically ejects a physical **Print** that develops in-hand and can be mounted into the **Journal** or exported as an image file.

## Consequences

- Gear interaction logic and 3D meshes must bind through a shared slot/model interface rather than hardcoding one mesh or control layout per tool.
- Movement remains a contemplative zero-HUD naturalist simulation (subtle uphill grade pace adjustment and optional breath audio, zero stamina bars or survival stats), centered on **Journal** `Hiked` Entries, **Wildlife** observations, and mounted **Prints**.
