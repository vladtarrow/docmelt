[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | **Français** | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# docmelt

**Convertit les fichiers Word, PowerPoint, Excel, PDF, HTML, EPUB, notebook et ZIP en Markdown au format de markitdown avec un seul exécutable : sans Python, sans installation, avec un serveur MCP et une skill pour agents intégrés.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/docmelt/actions/workflows/ci.yml)

![docmelt convertit une facture PDF et une présentation PowerPoint en Markdown](docs/demo.svg)

*L'image ci-dessus est la sortie réelle de `scripts/render-demo.ts`, qui exécute docmelt sur des fichiers du corpus de test.*

Sur un corpus de test public, la sortie de docmelt est identique octet pour octet à celle de [markitdown](https://github.com/microsoft/markitdown) pour 13 fichiers sur 25, et les mots concordent à 99.0% au total (détails dans [Parité avec markitdown](#parité-avec-markitdown)).

## Démarrage rapide

Windows (PowerShell) :

```powershell
Invoke-WebRequest https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-windows-x64.exe -OutFile docmelt.exe
.\docmelt.exe report.docx -o report.md
```

Linux (sur macOS avec Apple silicon, utilisez `docmelt-darwin-arm64`) :

```sh
curl -fL -o docmelt https://github.com/vladtarrow/docmelt/releases/latest/download/docmelt-linux-x64 && chmod +x docmelt
./docmelt report.pdf -o report.md
```

Avec Node.js 20 ou plus récent, rien à télécharger :

```sh
npx -y github:vladtarrow/docmelt report.pptx
```

## Fonctionnalités

- **Un fichier, trois plateformes :** exécutables Windows x64, Linux x64 et macOS arm64. Sans Python, sans runtime, fonctionne hors ligne.
- **Entrées :** DOCX, PPTX, XLSX, PDF (couche texte), HTML et URL, CSV/TSV, JSON/JSON Lines, XML avec les flux RSS et Atom, EPUB, notebooks Jupyter, ZIP (tous les fichiers pris en charge qu'il contient, récursivement) et métadonnées d'images (PNG, JPEG, GIF, WebP, BMP, TIFF) sans exiftool.
- **Sortie compatible avec markitdown :** mêmes titres, tableaux, marqueurs de diapositives, titres de feuilles et en-têtes ZIP, vérifiés par une suite de parité dans la CI.
- **Options de ligne de commande comme celles de markitdown :** `-o`, `-x/--extension`, `-m/--mime-type`, `-c/--charset`, `--keep-data-uris`, et lecture depuis stdin.
- **Dossiers :** `docmelt ./inbox -o ./inbox-md` convertit chaque fichier pris en charge et reproduit l'arborescence du dossier.
- **Les équations Word deviennent du LaTeX** (`$$x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}$$`).
- **`--json`** affiche `{source, format, title, markdown, warnings}` pour les scripts.
- **Serveur MCP :** `docmelt mcp` expose un seul outil, `convert_to_markdown(path_or_url)`, avec en option un bac à sable `--root` et `--no-fetch`.
- **Skill pour agents** dans [`skills/docmelt/`](skills/docmelt/SKILL.md) : elle indique aux agents de code de convertir les documents binaires au lieu d'en lire les octets bruts.

### Utilisation depuis des agents de code

Plugin Claude Code (skill et serveur MCP ; le serveur MCP nécessite Node.js 20+) :

```
/plugin marketplace add vladtarrow/docmelt
/plugin install docmelt@docmelt
```

La skill seule, pour Claude Code, Codex, Cursor, OpenCode et d'autres agents (l'installateur nécessite Node.js 22.20+) :

```sh
npx skills add vladtarrow/docmelt
```

Serveur MCP uniquement, avec l'exécutable dans votre PATH :

```sh
claude mcp add --transport stdio docmelt -- docmelt mcp
codex mcp add docmelt -- docmelt mcp
gemini mcp add -s user docmelt docmelt mcp
opencode mcp add docmelt -- docmelt mcp
```

<details>
<summary>Fichiers de configuration pour Cursor, VS Code, Claude Desktop, Codex, Gemini CLI et OpenCode</summary>

Cursor (`~/.cursor/mcp.json` ou `.cursor/mcp.json`), Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json` sous Windows, `~/Library/Application Support/Claude/claude_desktop_config.json` sous macOS), Gemini CLI (`~/.gemini/settings.json`) et projets Claude Code (`.mcp.json`) :

```json
{ "mcpServers": { "docmelt": { "type": "stdio", "command": "docmelt", "args": ["mcp"] } } }
```

VS Code / GitHub Copilot (`.mcp.json` à la racine de l'espace de travail ou `~/.copilot/mcp-config.json`) :

```json
{ "mcpServers": { "docmelt": { "type": "stdio", "command": "docmelt", "args": ["mcp"], "tools": ["*"] } } }
```

Codex CLI (`~/.codex/config.toml`) :

```toml
[mcp_servers.docmelt]
command = "docmelt"
args = ["mcp"]
```

OpenCode (`opencode.json`) :

```json
{ "mcp": { "servers": { "docmelt": { "type": "local", "command": ["docmelt", "mcp"] } } } }
```

Sans l'exécutable, utilisez `"command": "node"` avec `"args": ["/absolute/path/to/docmelt/bin/docmelt.mjs", "mcp"]`. Claude Desktop exige des chemins absolus.

</details>

### Utilisation dans GitHub Actions

Convertit des documents en Markdown dans un workflow, par exemple avant de les indexer pour du RAG. L'action télécharge le binaire de la release adapté au runner (Linux x64, Windows x64, macOS arm64), vérifie sa somme SHA-256 et écrit `<output>/<path>.md` pour chaque correspondance. Sorties : `output`, `count`, `docmelt` (chemin de l'exécutable).

```yaml
- uses: actions/checkout@v4
- uses: vladtarrow/docmelt@v0.1.2
  with:
    files: |
      docs/**/*.docx
      reports/*.pdf
    output: markdown
- run: ls -R markdown
```

## Fonctionnement

docmelt est écrit en TypeScript et compilé avec `bun build --compile` en un seul exécutable, qui embarque le runtime Bun. Chaque format a son propre convertisseur :

| Format | Méthode |
| --- | --- |
| DOCX | [mammoth.js](https://github.com/mwilliamson/mammoth.js) vers HTML (markitdown utilise python-mammoth, du même auteur), puis HTML vers Markdown ; les équations passent par un portage du module OMML vers LaTeX de markitdown |
| HTML, EPUB, flux | Un portage TypeScript de [markdownify](https://github.com/matthewwithanm/python-markdownify) 1.2.4 avec les règles personnalisées de markitdown, sur [htmlparser2](https://github.com/fb55/htmlparser2) |
| PPTX, XLSX | OOXML lu directement. Les formes suivent l'ordre et les règles d'espaces réservés de python-pptx, et les cellules utilisent le formatage des nombres de pandas |
| PDF | [pdf.js](https://github.com/mozilla/pdf.js) (via [unpdf](https://github.com/unjs/unpdf)) pour la couche texte. Les lignes et les paragraphes sont regroupés avec les marges de pdfminer, et le détecteur de formulaires/tableaux de markitdown est porté |
| CSV/TSV | Une transcription du lecteur `csv` de CPython |
| ZIP, images | Lecteur ZIP maison avec des limites contre les bombes ZIP ; EXIF, XMP, blocs de texte PNG et GPS analysés nativement |

Le même code est aussi distribué sous forme de bundle Node.js de 3 MB (`bin/docmelt.mjs`), c'est lui qu'exécutent `npx` et le plugin Claude Code.

### Parité avec markitdown

[`corpus/files/`](corpus/) contient 27 documents de test, tous générés par [`bench/make_corpus.py`](bench/make_corpus.py). [`bench/run_markitdown.py`](bench/run_markitdown.py) a enregistré la sortie de markitdown 0.1.9 pour chacun, et `bun run parity` (aussi exécuté dans la CI) compare docmelt à ces références. La *similarité* vaut 2·LCS / (|a|+|b|) sur les mots des deux sorties, après normalisation Unicode et passage en minuscules, ponctuation et syntaxe Markdown retirées. *Identique* signifie égal octet pour octet.

| Format | Fichiers | Identiques | Similarité moyenne | Minimum |
| --- | --- | --- | --- | --- |
| DOCX | 4 | 3/4 | 100.0% | 100.0% |
| PPTX | 2 | 0/2 | 100.0% | 100.0% |
| XLSX | 2 | 0/2 | 98.0% | 96.6% |
| PDF | 3 | 1/3 | 94.9% | 87.0% |
| HTML | 2 | 1/2 | 100.0% | 100.0% |
| CSV, TSV | 2 | 1/2 | 100.0% | 100.0% |
| EPUB | 1 | 1/1 | 100.0% | 100.0% |
| Notebook | 1 | 1/1 | 100.0% | 100.0% |
| JSON, JSON Lines | 2 | 0/2 | 97.6% | 97.6% |
| XML, RSS, Atom | 3 | 2/3 | 99.6% | 98.7% |
| ZIP | 1 | 1/1 | 100.0% | 100.0% |
| Texte, Markdown | 2 | 2/2 | 100.0% | 100.0% |
| **Total** | **25** | **13/25** | **99.0%** | **87.0%** |

Les deux images ne sont pas comparées, car markitdown n'affiche rien pour les images si exiftool n'est pas installé. Les résultats par fichier se trouvent dans [`bench/results/parity.md`](bench/results/parity.md). Le corpus est synthétique et petit ; les vrais documents sont plus désordonnés, ces chiffres sont donc à prendre comme un test de non-régression, pas comme une garantie.

### Différences de docmelt

Chacune de ces différences est volontaire :

- **PDF :** sur le fichier à deux colonnes, les deux outils produisent les mêmes 1,100 mots, mais pdfminer remonte un paragraphe du haut de la colonne de droite sous le titre, alors que docmelt conserve l'ordre de dessin (87.0% de similarité). docmelt n'affiche jamais non plus d'espaces réservés `(cid:127)` pour les glyphes non mappés, laisse les puces de liste à leur place et sépare les pages par une ligne vide au lieu d'un saut de page.
- **Tableaux :** un `|` dans une cellule est échappé, il ne peut donc pas scinder la cellule. Un `<caption>` ne supprime plus le séparateur d'en-tête, et un tableau imbriqué dans une cellule est aplati en `a / b; c / d` au lieu d'être réparti sur des colonnes supplémentaires.
- **XLSX :** les cellules vides restent vides au lieu de `NaN`, les cellules en erreur affichent leur code (`#DIV/0!`) et les retours à la ligne dans une cellule deviennent des espaces au lieu d'un `\n` littéral.
- **PPTX :** un retour à la ligne dans un paragraphe devient un saut de ligne au lieu d'un caractère de tabulation verticale.
- **JSON, JSON Lines, XML générique** sont placés dans un bloc de code délimité. Le TSV devient un tableau.
- **Notebooks :** le langage du bloc de code vient des métadonnées du notebook au lieu d'être toujours `python`.
- **Images :** taille, EXIF, GPS et champs de texte PNG sont lus sans exiftool.

## Comparaison avec d'autres outils

### Vitesse et mémoire par rapport à markitdown

Machine: Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz, 32 GB RAM, Windows 10 (10.0.19045). markitdown 0.1.9 on Python 3.12.10; docmelt executable built with Bun 1.3.14 (96.2 MB). Measured 2026-11-30.

| File | Size | CLI: docmelt | CLI: markitdown | Speed-up | Peak memory: docmelt | Peak memory: markitdown | In-process: docmelt | In-process: markitdown | Speed-up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| docx | 37 KB | 1.00 s | 13.72 s | 13.8x | 119 MB | 161 MB | 122 ms | 867 ms | 7.1x |
| pptx | 44 KB | 0.75 s | 13.26 s | 17.8x | 81 MB | 149 MB | 15 ms | 93 ms | 6.2x |
| xlsx | 6 KB | 0.55 s | 14.03 s | 25.7x | 76 MB | 148 MB | 7 ms | 97 ms | 13.6x |
| pdf | 3 KB | 1.06 s | 14.68 s | 13.9x | 96 MB | 149 MB | 19 ms | 216 ms | 11.4x |
| html | 3 KB | 0.51 s | 16.29 s | 31.7x | 74 MB | 149 MB | 4 ms | 39 ms | 9.3x |
| docx (large) | 82 KB | 1.85 s | 18.74 s | 10.1x | 161 MB | 164 MB | 659 ms | 4325 ms | 6.6x |
| pptx (large) | 164 KB | 0.75 s | 16.21 s | 21.6x | 111 MB | 154 MB | 109 ms | 2096 ms | 19.3x |
| xlsx (large) | 1,044 KB | 1.92 s | 54.22 s | 28.2x | 190 MB | 424 MB | 941 ms | 32458 ms | 34.5x |
| pdf (large) | 126 KB | 1.17 s | 41.10 s | 35.2x | 150 MB | 152 MB | 527 ms | 33004 ms | 62.6x |
| html (large) | 316 KB | 0.76 s | 17.48 s | 23.0x | 107 MB | 150 MB | 142 ms | 1838 ms | 13.0x |
| csv (large) | 3,736 KB | 1.24 s | 14.81 s | 12.0x | 215 MB | 215 MB | 548 ms | 2727 ms | 5.0x |
| epub (large) | 99 KB | 0.64 s | 13.66 s | 21.2x | 87 MB | 149 MB | 161 ms | 333 ms | 2.1x |

*CLI* signifie un processus par fichier, démarrage et imports compris (les imports Python représentent ici l'essentiel des ~13 s de markitdown). *En processus* correspond à une conversion avec l'outil déjà chargé. La mémoire maximale est le pic du working set du processus. Médianes de 2 à 5 exécutions sur un portable où d'autres programmes tournaient : les rapports sont approximatifs. [`bench/bench.py`](bench/bench.py), [`bench/results/bench.json`](bench/results/bench.json)

### Autres outils

| Projet | Description | Points où il fait mieux que docmelt |
| --- | --- | --- |
| [microsoft/markitdown](https://github.com/microsoft/markitdown) | L'original en Python (MIT) que suit docmelt | Beaucoup plus de formats d'entrée (Outlook `.msg`, ancien `.xls`, transcription audio, YouTube, Azure Document Intelligence pour l'OCR), légendes d'images par LLM, un système de plugins, une API Python et une large communauté |
| [SylphxAI/anymd](https://github.com/SylphxAI/anymd) | Une CLI et un serveur MCP en Rust | OCR, audio et vidéo, outils MCP de plan et de recherche, paquets pour npm, PyPI, Homebrew et Docker. Il cherche à faire mieux que la sortie de markitdown, pas à la reproduire |
| [muthuishere/anymd](https://github.com/muthuishere/anymd) | Une bibliothèque et un binaire en Go pur | Une API de bibliothèque Go et un binaire statique de 15 MB |
| [docling](https://github.com/docling-project/docling), [MinerU](https://github.com/opendatalab/MinerU) | IA documentaire en Python | Modèles de mise en page et OCR pour les numérisations, les PDF complexes et les tableaux ; beaucoup plus lourds |
| [pandoc](https://pandoc.org/) | Convertisseur de documents universel | Écrit autant qu'il lit, avec des dizaines de formats et un lecteur DOCX éprouvé ; pas d'entrée PDF |

Choisissez docmelt si vous voulez la sortie de markitdown dans des pipelines ou des agents sans environnement Python.

## FAQ

**Est-ce que mes documents sont envoyés quelque part ?** Non. La conversion s'exécute localement. Le seul accès réseau est le téléchargement d'une URL que vous fournissez, ou qu'un client MCP demande. Il n'y a pas de télémétrie. Voir [SECURITY.md](SECURITY.md).

**Peut-on confier le serveur MCP à un agent sans risque ?** Il peut lire tout fichier lisible par le processus et télécharger n'importe quelle URL. Utilisez `docmelt mcp --root <project folder> --no-fetch` pour le restreindre. Le texte converti peut contenir des injections de prompt ; docmelt ne les filtre pas.

**PDF numérisés ?** docmelt ne lit que la couche texte. Les pages numérisées ne produisent aucun texte et un avertissement, car il n'y a pas d'OCR dans la v0.1.

**Pourquoi l'exécutable est-il si gros ?** Il contient le runtime JavaScript Bun : environ 96 MB sous Windows, 92 MB sous Linux et 64 MB sous macOS, soit 24–38 MB compressé. À titre de comparaison, un venv Python avec `markitdown[all]` occupait 281 MB sur la machine de benchmark. Le bundle Node.js fait 3 MB.

**Qu'est-ce qui n'est pas pris en charge ?** Les anciens fichiers Office binaires (`.doc`, `.xls`, `.ppt`), Outlook `.msg`, l'audio, la vidéo, l'OCR et les PDF protégés par mot de passe.

**La redirection PowerShell abîme le texte.** Windows PowerShell 5.1 réencode la sortie redirigée avec `>`. Utilisez plutôt `-o file.md`.

## Contribuer

Les issues et les pull requests sont les bienvenues. [CONTRIBUTING.md](CONTRIBUTING.md) explique le corpus, les références de parité et les tests (`bun test`, `bun run parity`).

## Licence

MIT, voir [LICENSE](LICENSE). Le code tiers intégré et le code porté conservent leurs licences ; voir [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Remerciements

Inspiré de [microsoft/markitdown](https://github.com/microsoft/markitdown) (MIT), dont docmelt porte les convertisseurs. Le convertisseur HTML est un portage de [python-markdownify](https://github.com/matthewwithanm/python-markdownify) (MIT), et le convertisseur d'équations Word provient de [dwml](https://github.com/xiilei/dwml) (Apache-2.0) via markitdown. L'analyse est assurée par [mammoth.js](https://github.com/mwilliamson/mammoth.js), [pdf.js](https://github.com/mozilla/pdf.js), [unpdf](https://github.com/unjs/unpdf), [htmlparser2](https://github.com/fb55/htmlparser2) et [fflate](https://github.com/101arrowz/fflate). Les exécutables sont compilés avec [Bun](https://bun.sh).
