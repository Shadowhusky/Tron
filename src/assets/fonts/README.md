# Fonts

| File | Source | Contents |
| --- | --- | --- |
| `tron-sans.woff2` | [Geist](https://github.com/vercel/geist-font) 1.10, variable | Latin and Cyrillic, weight 100 to 900 |
| `tron-mono.woff2` | Geist Mono 1.10, variable | Latin and Cyrillic, weight 100 to 900 |
| `tron-box.woff2` | Geist Mono box drawing, [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) Powerline symbols, and the separators of prompts from Nerd Fonts | U+2500-259F, U+E0A0-E0BF |
| `tron-symbols.woff2` | [Nerd Fonts](https://github.com/ryanoasis/nerd-fonts) 3.5.1, symbols only | The icons that prompts like Starship and programs like eza and lazygit print, U+E000-E00A, U+E0C0-E0D7, U+E200-F533, U+F0001-F1AF0 |

The first three are subset copies, licensed under the SIL Open Font License 1.1, https://openfontlicense.org. Copyright 2023 Vercel, in collaboration with basement.studio. Copyright 2020 The JetBrains Mono Project Authors.

`scripts/fonts/symbols.py` fits the symbols to the cells of Tron Mono, and the separators to a whole row of the terminal. Nerd Fonts is licensed under the MIT License, copyright 2014 Ryan L McIntyre. Its icons come from these sets:

| Icons | License |
| --- | --- |
| [Codicons](https://github.com/microsoft/vscode-codicons), [Font Awesome](https://github.com/FortAwesome/Font-Awesome) | CC BY 4.0 |
| [Devicon](https://github.com/devicons/devicon), [Font Awesome Extension](https://github.com/AndreLZGava/font-awesome-extension), [Octicons](https://github.com/primer/octicons), [Powerline Extra Symbols](https://github.com/ryanoasis/powerline-extra-symbols), [Seti UI](https://github.com/jesseweed/seti-ui), [IEC Power Symbols](https://github.com/jloughry/Unicode) | MIT |
| [Material Design Icons](https://github.com/Templarian/MaterialDesign-Font) | Apache 2.0 |
| [Pomicons](https://github.com/gabrielelana/pomicons), [Weather Icons](https://github.com/erikflowers/weather-icons) | SIL OFL 1.1 |
| [Font Logos](https://github.com/lukas-w/font-logos) | Unlicense |

The vertical strokes in `tron-box` reach past the top and bottom of the character, so frames drawn by terminal programs join up at any line height.
