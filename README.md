# Feder ✒️

A private, Scrivener-style writing studio for novels. It runs in the browser and installs to the iPhone home screen. It's free to run, with no server and no account.

**Live:** https://thisisdbm.github.io/Feder/

## What it does

| Scrivener idea | In Feder |
|---|---|
| Binder | Nested folders and documents for the Manuscript, Characters, Places, Research, Notes, Templates and Trash. Drag to reorder (desktop) or use the ⋯ menu (phone): move up/down, indent/outdent, move to… |
| Scrivenings | Select a folder and you can edit every scene inside it as one continuous text |
| Corkboard | An index card for each document, with an editable synopsis, label colour and status stamp. Drag the grip to reorder |
| Outliner | Title, synopsis, label, status, word count and target in one table |
| Inspector | Synopsis, label, status, keywords, document target, include in compile, document notes and project notes |
| Snapshots | Freeze a version, compare it with the current text (paragraph and word diff), roll back |
| Targets | Manuscript target with deadline maths (words/day), daily session target, streak, 30-day chart |
| Compile | Word (.docx, standard manuscript format), EPUB 3, PDF/print, Markdown, plain text |
| Composition mode | Focus mode, with optional dimming of surrounding paragraphs and typewriter scrolling |
| Inline annotations | Red notes in the text (⌘⇧A) that are left out when you compile |
| Templates | Character sheet, place sheet, scene card, and you can add your own |
| Split editor | Desktop only: e.g. a character sheet next to the scene |

Added on top of Scrivener: read aloud (proofread by ear), import of .docx files (split at Heading 1/2 into chapters and scenes), .md and .txt, images and PDFs in Research, web links, full-text search, sepia and dark themes, and German/English per project.

## Where your writing lives

- **On the device** in the browser's IndexedDB. The app works fully offline.
- **Google Drive (optional):** automatic backup about 2 minutes after you stop typing, plus one dated copy per day (the last 14 days are kept), all in a `Feder Backups` folder. Feder uses the `drive.file` scope, so it can only see files it created itself. If a newer version exists from another device, Feder offers to load it when you open the project.
- **Manual:** ⋯ → Download backup (.json). Import it again from the library.

### Google Drive setup (one time, free)
1. Go to console.cloud.google.com, open a project (or create one), go to **APIs & Services → Library** and enable the **Google Drive API**.
2. Open the **OAuth consent screen**: choose External, leave it in Testing, and add your Gmail as a **Test user**.
3. Go to **Credentials → Create credentials → OAuth client ID → Web application**:
   - Authorised JavaScript origin: `https://thisisdbm.github.io`
   - Authorised redirect URI: `https://thisisdbm.github.io/Feder/`
4. Copy the Client ID into Feder → Settings → Google Drive backup, then tap Connect.

Google ends the session after about an hour. The cloud icon then turns amber, and one tap reconnects.

## Code

Plain HTML/CSS/JS (ES modules) with no build step and no dependencies.
`js/app.js` contains the UI, `js/db.js` IndexedDB storage, `js/export.js` the compile formats, `js/drive.js` the Google Drive code, and `js/util.js` helpers (including a small zip writer).
The app icons are drawn by `make_icons.py` when the GitHub Action deploys the site.
