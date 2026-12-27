/**
 * Curated free & open-source tools for Ubuntu Server (UbuntuToolsHub data).
 *
 * Restored 2026-12-27 (see defaultSystemPrompts.ts header). Shapes are
 * derived from the consumer: src/components/UbuntuToolsHub.tsx renders
 * id/name/category/summary/license/deployType/ubuntuInstall/officialUrl and
 * optional binaryKey; `binaryKey` values MUST match the keys probed by
 * `UBUNTU_TOOL_BINARIES` in server.ts (`/api/tools/ubuntu-status`) or the
 * "installed on host" detection silently never fires. Categories are the
 * exact union used by the hub's filter chips.
 */

export type UbuntuToolCategory =
  | "AI & Dev"
  | "Video & Audio"
  | "Files & Text"
  | "System & Containers"
  | "Networking & Web"
  | "Image & OCR"
  | "Research & Learning";

export interface UbuntuFreeTool {
  id: string;
  name: string;
  category: UbuntuToolCategory;
  summary: string;
  /** Directory/section this entry was curated from (searchable). */
  sourceSection: string;
  license: string;
  /** How the tool is typically deployed on Ubuntu (shown as a badge). */
  deployType: string;
  ubuntuInstall: string;
  officialUrl: string;
  /** Key into server.ts UBUNTU_TOOL_BINARIES for host detection (optional). */
  binaryKey?: string;
}

export const UBUNTU_FREE_TOOLS: UbuntuFreeTool[] = [
  // ---- AI & Dev ----
  {
    id: "ollama",
    name: "Ollama",
    category: "AI & Dev",
    summary: "Run large language models locally with a simple CLI and an OpenAI-compatible API server.",
    sourceSection: "Local AI Runtimes",
    license: "MIT",
    deployType: "Official Script",
    ubuntuInstall: "curl -fsSL https://ollama.com/install.sh | sh",
    officialUrl: "https://ollama.com",
    binaryKey: "ollama"
  },
  {
    id: "git",
    name: "Git",
    category: "AI & Dev",
    summary: "Distributed version control — required to fetch, build, and update this project.",
    sourceSection: "Developer Essentials",
    license: "GPL-2.0",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y git",
    officialUrl: "https://git-scm.com",
    binaryKey: "git"
  },
  {
    id: "ripgrep",
    name: "ripgrep (rg)",
    category: "AI & Dev",
    summary: "Very fast recursive text search across a codebase, respecting .gitignore by default.",
    sourceSection: "Developer Essentials",
    license: "MIT / Unlicense",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y ripgrep",
    officialUrl: "https://github.com/BurntSushi/ripgrep",
    binaryKey: "ripgrep"
  },
  {
    id: "fzf",
    name: "fzf",
    category: "AI & Dev",
    summary: "Fuzzy finder for files, commands, and history — pairs well with ripgrep and tmux.",
    sourceSection: "Developer Essentials",
    license: "MIT",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y fzf",
    officialUrl: "https://github.com/junegunn/fzf",
    binaryKey: "fzf"
  },
  {
    id: "tmux",
    name: "tmux",
    category: "AI & Dev",
    summary: "Terminal multiplexer for persistent server sessions that survive SSH disconnects.",
    sourceSection: "Developer Essentials",
    license: "ISC",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y tmux",
    officialUrl: "https://github.com/tmux/tmux",
    binaryKey: "tmux"
  },
  {
    id: "python3",
    name: "Python 3",
    category: "AI & Dev",
    summary: "Python 3 runtime and pip — needed by ML tooling, automation scripts, and model servers.",
    sourceSection: "Language Runtimes",
    license: "PSF",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y python3 python3-pip python3-venv",
    officialUrl: "https://www.python.org",
    binaryKey: "python3"
  },
  {
    id: "node",
    name: "Node.js 22 LTS",
    category: "AI & Dev",
    summary: "JavaScript runtime used to build and serve Alo AI (production build runs on port 3000).",
    sourceSection: "Language Runtimes",
    license: "MIT",
    deployType: "Official Script",
    ubuntuInstall: "curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs",
    officialUrl: "https://nodejs.org",
    binaryKey: "node"
  },
  {
    id: "sqlite3",
    name: "SQLite 3",
    category: "AI & Dev",
    summary: "Serverless embedded SQL database and CLI — handy for inspecting local app data.",
    sourceSection: "Language Runtimes",
    license: "Public Domain",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y sqlite3",
    officialUrl: "https://sqlite.org",
    binaryKey: "sqlite3"
  },

  // ---- Video & Audio ----
  {
    id: "ffmpeg",
    name: "FFmpeg",
    category: "Video & Audio",
    summary: "The universal media toolkit: transcode, trim, extract audio, and manipulate video/audio streams.",
    sourceSection: "Media Tools",
    license: "GPL-2.0+",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y ffmpeg",
    officialUrl: "https://ffmpeg.org",
    binaryKey: "ffmpeg"
  },
  {
    id: "yt-dlp",
    name: "yt-dlp",
    category: "Video & Audio",
    summary: "Download and archive audio/video from thousands of sites with format selection and subtitles.",
    sourceSection: "Media Tools",
    license: "Unlicense",
    deployType: "Binary Release",
    ubuntuInstall: "sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp && sudo chmod a+rx /usr/local/bin/yt-dlp",
    officialUrl: "https://github.com/yt-dlp/yt-dlp",
    binaryKey: "yt-dlp"
  },
  {
    id: "handbrake",
    name: "HandBrake CLI",
    category: "Video & Audio",
    summary: "Batch video transcoding with presets (HandBrakeCLI) for compressing and converting media libraries.",
    sourceSection: "Media Tools",
    license: "GPL-2.0",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y handbrake-cli",
    officialUrl: "https://handbrake.fr",
    binaryKey: "handbrake"
  },

  // ---- Files & Text ----
  {
    id: "pandoc",
    name: "Pandoc",
    category: "Files & Text",
    summary: "Universal document converter between Markdown, HTML, PDF, DOCX, EPUB, and more.",
    sourceSection: "Document Tools",
    license: "GPL-2.0",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y pandoc",
    officialUrl: "https://pandoc.org",
    binaryKey: "pandoc"
  },
  {
    id: "rclone",
    name: "rclone",
    category: "Files & Text",
    summary: "Sync and mount 40+ cloud storage providers from the command line (rsync for cloud drives).",
    sourceSection: "Document Tools",
    license: "MIT",
    deployType: "Official Script",
    ubuntuInstall: "curl https://rclone.org/install.sh | sudo bash",
    officialUrl: "https://rclone.org",
    binaryKey: "rclone"
  },
  {
    id: "syncthing",
    name: "Syncthing",
    category: "Files & Text",
    summary: "Continuous peer-to-peer file synchronization between your servers and devices — no cloud middleman.",
    sourceSection: "Document Tools",
    license: "MPL-2.0",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y syncthing",
    officialUrl: "https://syncthing.net",
    binaryKey: "syncthing"
  },
  {
    id: "7zip",
    name: "7-Zip (p7zip)",
    category: "Files & Text",
    summary: "High-compression archiver CLI (7z) for creating and extracting zip/7z/tar archives.",
    sourceSection: "Document Tools",
    license: "LGPL-2.1+",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y p7zip-full",
    officialUrl: "https://www.7-zip.org",
    binaryKey: "7zip"
  },

  // ---- System & Containers ----
  {
    id: "docker",
    name: "Docker Engine",
    category: "System & Containers",
    summary: "Container runtime for packaging sidecars and services (gateways, model servers, databases).",
    sourceSection: "Containers & Ops",
    license: "Apache-2.0",
    deployType: "Official Script",
    ubuntuInstall: "curl -fsSL https://get.docker.com | sudo sh",
    officialUrl: "https://www.docker.com",
    binaryKey: "docker"
  },
  {
    id: "podman",
    name: "Podman",
    category: "System & Containers",
    summary: "Daemonless container engine, largely Docker-compatible, rootless by design.",
    sourceSection: "Containers & Ops",
    license: "Apache-2.0",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y podman",
    officialUrl: "https://podman.io",
    binaryKey: "podman"
  },
  {
    id: "lazydocker",
    name: "lazydocker",
    category: "System & Containers",
    summary: "Terminal UI for Docker/Podman containers, images, volumes, and logs.",
    sourceSection: "Containers & Ops",
    license: "MIT",
    deployType: "Binary Release",
    ubuntuInstall: "curl -s https://raw.githubusercontent.com/jesseduffield/lazydocker/master/scripts/install_update_linux.sh | sudo bash",
    officialUrl: "https://github.com/jesseduffield/lazydocker",
    binaryKey: "lazydocker"
  },
  {
    id: "htop",
    name: "htop",
    category: "System & Containers",
    summary: "Interactive process and resource monitor for live host health checks.",
    sourceSection: "System Monitoring",
    license: "GPL-2.0",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y htop",
    officialUrl: "https://htop.dev",
    binaryKey: "htop"
  },
  {
    id: "btop",
    name: "btop",
    category: "System & Containers",
    summary: "Resource monitor with graphs for CPU, memory, disk, and network activity.",
    sourceSection: "System Monitoring",
    license: "Apache-2.0",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y btop",
    officialUrl: "https://github.com/aristocratos/btop",
    binaryKey: "btop"
  },
  {
    id: "ncdu",
    name: "ncdu",
    category: "System & Containers",
    summary: "Interactive disk-usage analyzer — find what is eating server storage, fast.",
    sourceSection: "System Monitoring",
    license: "MIT",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y ncdu",
    officialUrl: "https://dev.yorhel.nl/ncdu",
    binaryKey: "ncdu"
  },

  // ---- Networking & Web ----
  {
    id: "caddy",
    name: "Caddy",
    category: "Networking & Web",
    summary: "Automatic HTTPS reverse proxy — the recommended TLS front door for Alo AI on Ubuntu.",
    sourceSection: "Web Servers & Proxies",
    license: "Apache-2.0",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https && curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg && curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list && sudo apt update && sudo apt install -y caddy",
    officialUrl: "https://caddyserver.com",
    binaryKey: "caddy"
  },
  {
    id: "nginx",
    name: "NGINX",
    category: "Networking & Web",
    summary: "Battle-tested web server and reverse proxy with fine-grained routing/cache controls.",
    sourceSection: "Web Servers & Proxies",
    license: "BSD-2-Clause",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y nginx",
    officialUrl: "https://nginx.org",
    binaryKey: "nginx"
  },
  {
    id: "cloudflared",
    name: "cloudflared (Cloudflare Tunnel)",
    category: "Networking & Web",
    summary: "Outbound-only tunnel to expose local services publicly without opening inbound ports.",
    sourceSection: "Web Servers & Proxies",
    license: "Apache-2.0",
    deployType: "Binary Release",
    ubuntuInstall: "curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -o /tmp/cloudflared.deb && sudo dpkg -i /tmp/cloudflared.deb",
    officialUrl: "https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/",
    binaryKey: "cloudflared"
  },
  {
    id: "tailscale",
    name: "Tailscale",
    category: "Networking & Web",
    summary: "WireGuard-based private network (mesh VPN) for secure admin access to your servers.",
    sourceSection: "Web Servers & Proxies",
    license: "BSD-3-Clause (client)",
    deployType: "Official Script",
    ubuntuInstall: "curl -fsSL https://tailscale.com/install.sh | sh",
    officialUrl: "https://tailscale.com",
    binaryKey: "tailscale"
  },

  // ---- Image & OCR ----
  {
    id: "imagemagick",
    name: "ImageMagick",
    category: "Image & OCR",
    summary: "Create, convert, and edit images from the CLI (convert/magick) — resizing, thumbnails, formats.",
    sourceSection: "Image & OCR Tools",
    license: "Apache-2.0",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y imagemagick",
    officialUrl: "https://imagemagick.org",
    binaryKey: "imagemagick"
  },
  {
    id: "tesseract",
    name: "Tesseract OCR",
    category: "Image & OCR",
    summary: "Optical character recognition engine — extract text from scanned documents and screenshots.",
    sourceSection: "Image & OCR Tools",
    license: "Apache-2.0",
    deployType: "APT Package",
    ubuntuInstall: "sudo apt install -y tesseract-ocr",
    officialUrl: "https://github.com/tesseract-ocr/tesseract",
    binaryKey: "tesseract"
  },

  // ---- Research & Learning ----
  {
    id: "zotero",
    name: "Zotero",
    category: "Research & Learning",
    summary: "Reference manager for collecting, organizing, and citing research sources and PDFs.",
    sourceSection: "Research Tools",
    license: "AGPL-3.0",
    deployType: "Tarball",
    ubuntuInstall: "curl -L https://www.zotero.org/download/client/dl?channel=release -o /tmp/zotero.tar.bz2 && sudo tar -xjf /tmp/zotero.tar.bz2 -C /opt && sudo ln -sf /opt/zotero/zotero /usr/local/bin/zotero",
    officialUrl: "https://www.zotero.org"
  },
  {
    id: "anki",
    name: "Anki",
    category: "Research & Learning",
    summary: "Spaced-repetition flashcards for mastering technical material and languages.",
    sourceSection: "Research Tools",
    license: "AGPL-3.0",
    deployType: "Tarball",
    ubuntuInstall: "curl -L https://github.com/ankitects/anki/releases/download/24.11/anki-24.11-linux-gnu-qt6.tar.zst -o /tmp/anki.tar.zst && sudo tar --use-compress-program=unzstd -xf /tmp/anki.tar.zst -C /opt && sudo /opt/anki-24.11-linux-gnu-qt6/install.sh",
    officialUrl: "https://apps.ankiweb.net"
  }
];
