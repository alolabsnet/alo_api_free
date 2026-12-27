# Resource catalog (verified 2026-12-27)

Deduplicated inventory of the resource list supplied 2026-12-27. Every GitHub repo below was verified live via the GitHub API on that date (126/126 resolved). Stars/language/description are the repos' own metadata at verification time.

**Security note:** inclusion here is *not* an endorsement or a safety review. Third-party code in this list has not been audited; anything marked INTEGRATED was wired in only where the wire format is OpenAI-compatible or tool-scoped and the existing security transports apply. Treat SMS gateways, cookie-automation music APIs, scrapers and "free API key" lists as untrusted until individually reviewed.

Dispositions: **INTEGRATED** (wired into this change) · **CANDIDATE** (fits gateway media/local engines but needs a dedicated adapter) · **CATALOG** (reference only — apps, clients, models, skill packs, lists).

## Integrated in this change (4)

- [ChrisCompton/omniroute](https://github.com/ChrisCompton/omniroute) ★1,862 — OmniRoute is an AI gateway for multi-provider LLMs: an OpenAI-compatible endpoint with smart routing, load balancing, retries,…  
  **Disposition:** Separate smaller OmniRoute project; the gateway spec follows cheaper-inference/OmniRoute.
- [cheaper-inference/OmniRoute](https://github.com/cheaper-inference/OmniRoute) ★96,856 · TypeScript — ~11.8B free tokens a month. 541 providers, 78 with free access. 311 free models. One OpenAI-compatible endpoint. Smart routing,…  
  **Disposition:** Registry spec `omniroute` (loopback sidecar, :20128). Already in securityPolicy sidecars.
- [gcui-art/suno-api](https://github.com/gcui-art/suno-api) ★3,344 · TypeScript — Use API to call the music generation AI of suno.ai, and easily integrate it into agents like GPTs.  
  **Disposition:** Tool `music_generate_tool` (config-gated via ALO_SUNO_API_BASE_URL; operator-hosted sidecar).
- [firecrawl/firecrawl](https://github.com/firecrawl/firecrawl) ★224,463 · TypeScript — Firecrawl is the knowledge infrastructure to make your agents smarter. It connects your agents to the web, and to Alexandria,…  
  **Disposition:** Registry spec `firecrawl` + FirecrawlProvider search backend (FIRECRAWL_API_KEY).

## Candidates — need a dedicated adapter (15)

- [ACE-Music/ACE-Step-1.5](https://github.com/ACE-Music/ACE-Step-1.5) ★16,758 · Python — The most powerful local music generation model that outperforms almost all commercial alternatives, supporting Mac, AMD, Intel,…  
  **Disposition:** Open music-gen model; needs a hosted/serving wrapper before it can be a media provider.
- [ElectricAlexis/NotaGen](https://github.com/ElectricAlexis/NotaGen) ★1,256 · Python — NotaGen: Advancing Musicality in Symbolic Music Generation with Large Language Model Training Paradigms  
  **Disposition:** Music notation/generation model — needs a serving wrapper.
- [HeartMuLa/heartlib](https://github.com/HeartMuLa/heartlib) ★3,895 · Python — HeartMuLa: open-source music foundation models by MuLa Labs (song generation, covers, codec, transcription). Try them online at…  
  **Disposition:** Music model library behind HeartMuLa — needs a serving wrapper.
- [Lightricks/LTX-Video](https://github.com/Lightricks/LTX-Video) ★11,856 · Python — Official repository for LTX-Video  
  **Disposition:** Video model — candidate via ComfyUI adapter.
- [Tencent-Hunyuan/HunyuanWorld-Voyager](https://github.com/Tencent-Hunyuan/HunyuanWorld-Voyager) ★1,635 · Python — Voyager is an interactive RGBD video generation model conditioned on camera input, and supports real-time 3D reconstruction.  
  **Disposition:** World/video generation model — candidate via ComfyUI-style adapter.
- [Tencent-Hunyuan/UniRL](https://github.com/Tencent-Hunyuan/UniRL) ★1,078 · Python — UniRL is a Framework for Unified Multimodal Model Reinforcement Learning  
  **Disposition:** RL/alignment toolkit for video models — research, not a serving endpoint.
- [Wan-Video/Wan2.1](https://github.com/Wan-Video/Wan2.1) ★17,830 · Python — Wan: Open and Advanced Large-Scale Video Generative Models  
  **Disposition:** Video model family — candidate via ComfyUI adapter.
- [Comfy-Org/ComfyUI](https://github.com/Comfy-Org/ComfyUI) ★153,331 · Python — The most powerful and modular diffusion model GUI, api and backend with a graph/nodes interface. The fastest local inference…  
  **Disposition:** Local diffusion backend (:8188, graph API). Needs a ComfyUI adapter for image/video providers.
- [fspecii/HeartMuLa-Studio](https://github.com/fspecii/HeartMuLa-Studio) ★656 · TypeScript — Suno-like music generation studio for HeartMuLa/heartlib - AI-powered music creation with reference audio style transfer  
  **Disposition:** UI for the HeartMuLa music model — depends on a serving wrapper for HeartMuLa.
- [kyutai-labs/pocket-tts](https://github.com/kyutai-labs/pocket-tts) ★10,748 · Python — A TTS that fits in your CPU (and pocket)  
  **Disposition:** Local CPU TTS; `serve` on :8000 exposes a custom HTTP API (web UI for voice trials), not OpenAI `/v1/audio/speech` — needs a dedicated TTS adapter. (Current /v1/audio/speech dispatch is OpenAI-hardcoded.)
- [lllyasviel/FramePack](https://github.com/lllyasviel/FramePack) ★17,591 · Python — Lets make video diffusion practical!  
  **Disposition:** Video model (runs via ComfyUI/diffusers pipelines) — candidate once a ComfyUI adapter exists.
- [multimodal-art-projection/YuE](https://github.com/multimodal-art-projection/YuE) ★14,192 · Python — YuE2: frontier music generation with symbolic planning, zero-shot covers, and agentic music editing.  
  **Disposition:** Music model (YuE) — needs a serving wrapper.
- [umbrellabeach/music-generation-with-DL](https://github.com/umbrellabeach/music-generation-with-DL) ★727 — Resources on Music Generation with Deep Learning  
  **Disposition:** Music generation research code — needs a serving wrapper.
- [unslothai/whisper.cpp](https://github.com/unslothai/whisper.cpp) ★18 · C++ — Port of OpenAI's Whisper model in C/C++  
  **Disposition:** Local STT engine; its server speaks `/inference`, not OpenAI `/audio/transcriptions` — needs an STT adapter.
- [zsxkib/cog-Hunyuan-Avatar](https://github.com/zsxkib/cog-Hunyuan-Avatar) ★11 · Python — 🤪Cogifed version of Tencent (Hunyuan)'s Open-Source Lip-Sync Model HunyuanVideo-Avatar🫦  
  **Disposition:** Replicate Cog packaging of a talking-avatar model — needs a serving adapter.

Already supported by existing Alo AI providers (for orientation): Google Gemini, OpenAI, Anthropic, OpenRouter, Groq, NVIDIA NIM, DeepSeek, Mistral, xAI, HuggingFace, Cerebras, Together, OpenCode Zen, 9Router, Ollama, vLLM, LM Studio, ElevenLabs, Tavily. (E.g. `lmstudio.ai`, the ElevenLabs org, and the HuggingFace org in the source list map to existing specs.)

## Catalog (109 repos)

### AI Agents, Skills & Builders (32)

- [obra/superpowers](https://github.com/obra/superpowers) ★344,308 · Shell — An agentic skills framework & software development methodology that works.
- [mvanhorn/last30days-skill](https://github.com/mvanhorn/last30days-skill) ★87,981 · Python — The #1 agentic social search engine. AI agent skill that researches any topic across Reddit, X, YouTube, TikTok, HN, Polymarket…
- [ruvnet/ruflo](https://github.com/ruvnet/ruflo) ★85,387 · TypeScript — 🌊 The original agent harness. Deploy intelligent multi-player swarms, coordinate autonomous workflows, and build conversational…
- [sickn33/agentic-awesome-skills](https://github.com/sickn33/agentic-awesome-skills) ★55,312 · Python — 3,978+ reusable AI agent skills for Claude Code, Codex, Cursor and Gemini CLI. AAS Core adds local catalog discovery,…
- [google/skills](https://github.com/google/skills) ★27,760 · Python — Agent Skills for Google products and technologies
- [nocobase/nocobase](https://github.com/nocobase/nocobase) ★25,412 · TypeScript — NocoBase is the open-source foundation for building business software with AI. With 30+ built-in enterprise capabilities…
- [ag-ui-protocol/ag-ui](https://github.com/ag-ui-protocol/ag-ui) ★24,001 · TypeScript — AG-UI: the Agent-User Interaction Protocol. Bring Agents into Frontend Applications.
- [NVIDIA/auto-ontology](https://github.com/NVIDIA/auto-ontology) ★21,033 · Python — Auto Ontology is a Python framework for building semantic, graph-based reasoning layers over data. It enables deterministic…
- [getagentseal/codeburn](https://github.com/getagentseal/codeburn) ★12,196 · TypeScript — Free, local tool to track AI coding token usage and cost across 37 tools and agents (Claude Code, Cursor, Codex, Gemini and…
- [matt1398/claude-devtools](https://github.com/matt1398/claude-devtools) ★4,105 · TypeScript — The missing DevTools for Claude Code — inspect session logs, tool calls, token usage, subagents, and context window in a visual…
- [orailnoor/cross-platform-llm-client](https://github.com/orailnoor/cross-platform-llm-client) ★2,995 · C++ — A unified cross-platform AI client supporting seamless transitions between standard cloud APIs and on-device, offline execution…
- [abdiraimov-otabek/dashboard-design-skill](https://github.com/abdiraimov-otabek/dashboard-design-skill) ★1,706 · Shell — A Claude Code skill for clean, honest dashboard UI: KPI tiles, charts, date pickers, ranked lists, states, layouts and a…
- [y5ez3g/facadecode](https://github.com/y5ez3g/facadecode) ★1,031 · Rust — A high-performance agent collaboration framework with a minimalist agent panel for IDEs.
- [sahilatahar/Code-Sync](https://github.com/sahilatahar/Code-Sync) ★336 · TypeScript — A real-time collaborative code editor featuring unique room generation, syntax highlighting, and auto-suggestions. Users can…
- [pass-agent/loomkin](https://github.com/pass-agent/loomkin) ★182 · Elixir — What if AI agents could form teams as fluidly as humans? Spawn specialists in milliseconds, share discoveries in real-time,…
- [EfficientStreet/hindsight](https://github.com/EfficientStreet/hindsight) ★179 — A self-improvement skill for AI coding assistants — reviews a session end-to-end and saves only the durable process lessons as…
- [ruvnet/rvm](https://github.com/ruvnet/rvm) ★166 · Rust — RVM — The Virtual Machine Built for the Agentic Age, in Rust.
- [agentailor/fullstack-langgraph-nextjs-agent](https://github.com/agentailor/fullstack-langgraph-nextjs-agent) ★136 · TypeScript — Production-ready Next.js template for building AI agents with LangGraph.js. Features MCP integration for dynamic tool loading,…
- [Mininglamp-OSS/octo-adapters](https://github.com/Mininglamp-OSS/octo-adapters) ★45 · TypeScript — Third-party adapters for OCTO — bridge AI agents, IM platforms, and external services into the OCTO workplace via OpenClaw…
- [nocobase/NocoCRM](https://github.com/nocobase/NocoCRM) ★40 · TypeScript — NocoCRM is a B2B sales CRM built on NocoBase, with AI agents that follow up leads and deals, review approvals and prepare tasks
- [codebuilder0101/pro-pentagi-AI-Agents-system](https://github.com/codebuilder0101/pro-pentagi-AI-Agents-system) ★36 · Go — Fully autonomous AI Agents system capable of performing complex penetration testing tasks
- [didvc/opencode-bwrap](https://github.com/didvc/opencode-bwrap) ★29 · Shell — Run opencode inside a bubblewrap sandbox — confine AI file access to your current working directory
- [Kushaal-k/Tessera](https://github.com/Kushaal-k/Tessera) ★23 · TypeScript — An open-source collaborative developer sandbox. Features real-time CRDT synchronization and secure remote code execution for…
- [AnubhavChaturvedi-GitHub/github-agent](https://github.com/AnubhavChaturvedi-GitHub/github-agent) ★13 · JavaScript — A chat page for your GitHub account that runs in the browser: list and create repositories, open issues, push files. Built with…
- [suryakunju/ai-with-surya](https://github.com/suryakunju/ai-with-surya) ★11 — Prompts, skills and templates from the AI with Surya YouTube channel. Real work with AI, explained simply.
- [dornenkrone/ResearStudio](https://github.com/dornenkrone/ResearStudio) ★7 — Open-source framework for building human-intervenable deep research agents with real-time collaboration between humans and AI.…
- [DirtyRacer1337/ThePornDB.bundle](https://github.com/DirtyRacer1337/ThePornDB.bundle) ★3 · Python — ThePornDB.bundle Plex Metadata Agent
- [Mininglamp-OSS/octo-channel-gateway](https://github.com/Mininglamp-OSS/octo-channel-gateway) ★2 · JavaScript — An Omni Channel Gateway built on Octo Runtime. Connect Octo IM platforms to AI agents through a standalone TypeScript SDK and…
- [entbappy/Travel-Tourism-Customer-Support-Multi-Agent-System](https://github.com/entbappy/Travel-Tourism-Customer-Support-Multi-Agent-System) ★2 · Python
- [honwee/dsh-plugin-mynah](https://github.com/honwee/dsh-plugin-mynah) ★2 · TypeScript — Give your DeepSeek Harness agent a talking face: drive a Mynah realtime digital human (speak, interrupt, sessions, channels,…
- [GongRzhe/remote-mcp-server-with-auth](https://github.com/GongRzhe/remote-mcp-server-with-auth) ★1 · TypeScript — Template for a remote MCP server with GitHub OAuth - following best practices for building MCP servers so you can take this as a…
- [AnubhavChaturvedi-GitHub/telegram-mcp](https://github.com/AnubhavChaturvedi-GitHub/telegram-mcp) ★0 · Python — MCP server for your own Telegram account: 30 tools to read, search, send and tidy up chats. Everything that changes something is…

### Data, Research & Misc (6)

- [huggingface/lerobot](https://github.com/huggingface/lerobot) ★29,723 · Python — 🤗 LeRobot: Making AI for Robotics more accessible with end-to-end learning
- [wb14123/seq2seq-couplet](https://github.com/wb14123/seq2seq-couplet) ★5,471 · Python — Play couplet with seq2seq model. 用深度学习对对联。
- [higurashi-ai/Haru](https://github.com/higurashi-ai/Haru) ★1,503 · Python — Haru: a low-latency, multilingual, full-duplex spoken dialogue model
- [atulapra/Emotion-detection](https://github.com/atulapra/Emotion-detection) ★1,359 · Python — Real-time Facial Emotion Detection using deep learning
- [ystemsrx/mini-nanoGPT](https://github.com/ystemsrx/mini-nanoGPT) ★389 · Python — One-click training of your own GPT. Training a GPT has never been easier for beginners. / 一键预训练+SFT一个属于自己的LLM，0基础训练GPT原来可以这么简单？
- [PankajMahanto/Human_Emotion_Detection_WAPPS](https://github.com/PankajMahanto/Human_Emotion_Detection_WAPPS) ★4 · Jupyter Notebook — Real-time Human Emotion Detection system using deep learning and facial expression recognition. Built with Python,…

### Email, SMS & Communication (11)

- [maillab/cloud-mail](https://github.com/maillab/cloud-mail) ★17,290 · JavaScript — An all-in-one email service platform powered by Cloudflare / 基于 Cloudflare 的一站式邮箱服务平台 / Cloudflare Email 邮箱 Mail
- [reacherhq/check-if-email-exists](https://github.com/reacherhq/check-if-email-exists) ★10,694 · Rust — Check if an email address exists without sending any email, written in Rust. Comes with a ⚙️ HTTP backend.
- [coworkinc/mailflare](https://github.com/coworkinc/mailflare) ★9,533 · TypeScript — Email and Workspace, open-source for Professionals and Teams
- [capcom6/android-sms-gateway](https://github.com/capcom6/android-sms-gateway) ★6,304 · Kotlin — The SMS Gateway for Android™ app enables sending and receiving SMS messages through an API that can be accessed directly on the…
- [M66B/FairEmail](https://github.com/M66B/FairEmail) ★4,925 · Java — Fully featured, open source, privacy friendly email app for Android
- [nyllon-software/SignuDoc](https://github.com/nyllon-software/SignuDoc) ★4,412 · TypeScript — Open-source document signature platform. Not affiliated with DocuSign.
- [daslearning-org/OpenSMS](https://github.com/daslearning-org/OpenSMS) ★409 · Python — An open-source solution for a SMS API Server hosted locally
- [GongRzhe/Human-In-the-Loop-MCP-Server](https://github.com/GongRzhe/Human-In-the-Loop-MCP-Server) ★164 · Python · **archived** — A powerful MCP Server that enables AI assistants like Claude to interact with humans through intuitive GUI dialogs. This server…
- [nodejs/email](https://github.com/nodejs/email) ★66 · JavaScript — MX server management for iojs.org (and eventually nodejs.org)
- [amjiddader/opensms](https://github.com/amjiddader/opensms) ★9 · Kotlin — Free SMS gateway api - Verify using SMS/WhatsApp
- [nexusrun/plunk](https://github.com/nexusrun/plunk) ★0 · TypeScript — The Open-Source Email Platform

### Free APIs & LLM Resources (1)

- [open-free-llm-api/awesome-freellm-apis](https://github.com/open-free-llm-api/awesome-freellm-apis) ★7,072 — 296+ free LLM APIs & free API keys from 21 providers — synced daily, probed every 3 days, manually reviewed. Real rate limits,…

### Marketing & Growth (5)

- [Jakeschincariol/youtube-agent-skill](https://github.com/Jakeschincariol/youtube-agent-skill) ★11,916 · Python — Eleven Claude skills that run a YouTube channel: scripts off 21 hook formulas with a scored hook, title and thumbnail linted as…
- [Ryze-AI-Adgent/marketing-engineering-skills](https://github.com/Ryze-AI-Adgent/marketing-engineering-skills) ★10,236 · JavaScript — Claude skills for marketing: 49 free marketing skills for Claude Code and claude.ai (Google Ads, Meta Ads, SEO, AI visibility) +…
- [unlayer/react-email-editor](https://github.com/unlayer/react-email-editor) ★5,269 · TypeScript — Drag-n-Drop Email Editor Component for React.js
- [postmill-ai/postmill-app](https://github.com/postmill-ai/postmill-app) ★380 · TypeScript — Open-source social media management platform with an integrated Creative Suite. Design, publish, schedule, and engage across 45+…
- [optifeed/optifeed-radar](https://github.com/optifeed/optifeed-radar) ★5 · TypeScript — Open-source AI brand + product visibility checker (GEO/AEO). Are your brand and products recommended by ChatGPT, Perplexity,…

### Miscellaneous & Unclassified (7)

- [odysseus-dev/odysseus](https://github.com/odysseus-dev/odysseus) ★96,576 · Python — Self-hosted AI workspace.
- [toeverything/AFFiNE](https://github.com/toeverything/AFFiNE) ★83,364 · TypeScript — There can be more than Notion and Miro. AFFiNE(pronounced [ə‘fain]) is a next-gen knowledge base that brings planning, sorting…
- [fmhy/edit](https://github.com/fmhy/edit) ★13,439 · JavaScript — Make changes to FMHY
- [Haoming02/sd-forge-couple](https://github.com/Haoming02/sd-forge-couple) ★475 · Python — An Extension for Forge Webui that implements Attention Couple
- [Cerebras/dynamo](https://github.com/Cerebras/dynamo) ★0 — A Datacenter Scale Distributed Inference Serving Framework
- [DirtyRacer1337/stash](https://github.com/DirtyRacer1337/stash) ★0 · Go — An organizer for your porn, written in Go. Documentation: https://docs.stashapp.cc
- [GongRzhe/servers](https://github.com/GongRzhe/servers) ★0 · JavaScript — Model Context Protocol Servers

### Mobile & Clients (9)

- [stablyai/orca](https://github.com/stablyai/orca) ★216,179 · TypeScript — Orca lets you run a fleet of bots with your own subscription (e.g. Claude Code, Grok, Agy, Codex). Available on desktop, mobile…
- [omnivore-app/omnivore](https://github.com/omnivore-app/omnivore) ★16,466 · TypeScript — Omnivore is a complete, open source read-it-later solution for people who like reading.
- [siteboon/claudecodeui](https://github.com/siteboon/claudecodeui) ★15,149 · TypeScript — Use Claude Code, OpenCode, Cursor CLI, and Codex on mobile and web with CloudCLI (aka Claude Code UI). CloudCLI is a free open…
- [a-ghorbani/pocketpal-ai](https://github.com/a-ghorbani/pocketpal-ai) ★10,773 · TypeScript — An app that brings language models directly to your phone.
- [alyssaxuu/omni](https://github.com/alyssaxuu/omni) ★7,907 · JavaScript — The all-in-one tool to supercharge your productivity ⌨️
- [anshpay/simbox](https://github.com/anshpay/simbox) ★3,793 · Python — Open-source execution fabric for mobile & Apple development: Linux x86sim/KVM/Android, outbound Mac/device mesh, policy routing,…
- [google/automotive-design-compose](https://github.com/google/automotive-design-compose) ★211 · Rust — Automotive Design for Compose is an extension to Jetpack Compose that allows every screen, component, and overlay of your…
- [SPICExLAB/MobilePoser](https://github.com/SPICExLAB/MobilePoser) ★154 · Python — Open-source implementation of MobilePoser: Real-Time Full-Body Pose Estimation and 3D Human Translation from IMUs in Mobile…
- [alexcaselli/Federated-Learning-for-Human-Mobility-Models](https://github.com/alexcaselli/Federated-Learning-for-Human-Mobility-Models) ★46 · Jupyter Notebook — Thanks to the proliferation of smart devices, such as smartphones and wearables, which are equipped with computation,…

### Music & Audio (17)

- [debpalash/VoiceStudio](https://github.com/debpalash/VoiceStudio) ★136,324 · Python — VoiceStudio is the open-source, fully-local ElevenLabs alternative — voice cloning, voice design, video dubbing, dictation,…
- [Alishahryar1/free-claude-code](https://github.com/Alishahryar1/free-claude-code) ★82,287 · Python — Use Claude Code, Codex, Antigravity, VSCode, Pi, and OpenCode (and 6 other harnesses) for free (1.3B+ free tokens) from your…
- [LibreChat-AI/LibreChat](https://github.com/LibreChat-AI/LibreChat) ★48,645 · TypeScript — The open-source, self-hosted AI platform. Unified access to OpenAI, Claude, Gemini, DeepSeek, local models & more. Features…
- [walidboulanouar/freefall](https://github.com/walidboulanouar/freefall) ★44,980 · Python — The #1 open-source alternative to OpenAI Skydive. Talk, it clicks. Voice + screen agent for macOS that works with any model.
- [zhouxiaoka/autoclip](https://github.com/zhouxiaoka/autoclip) ★25,376 · Python — AutoClip｜The open-source OpusClip alternative — local-first AI clipping & MCP server, zero subscriptions. 一个链接，一键出片。开源 AI…
- [tonhowtf/omniget](https://github.com/tonhowtf/omniget) ★15,115 · Rust — The original OmniGet. Free downloader for YouTube, music and the courses you bought (Hotmart, Udemy, Kiwify), and a local MCP…
- [altic-dev/FluidVoice](https://github.com/altic-dev/FluidVoice) ★13,838 · Swift — Fastest and only macOS Dictation app with most accurate on-device STT and custom trained AI cleanup model. Windows, iOS,…
- [Osmantic/ODS](https://github.com/Osmantic/ODS) ★8,334 · Python — Local AI on your own hardware: models, chat, agents, and workflows for Linux, Apple Silicon macOS, and Windows
- [PunithVT/ai-avatar-system](https://github.com/PunithVT/ai-avatar-system) ★617 · Python — 🎭 AI Avatar / digital human platform — upload a photo, clone a voice, talk to any face in real time with lip-sync video.…
- [Curated-Awesome-Lists/awesome-ai-music-generation](https://github.com/Curated-Awesome-Lists/awesome-ai-music-generation) ★519 — A curated compilation of AI-driven generative music resources and projects. Explore the blend of machine learning algorithms and…
- [AceDataCloud/Nexior](https://github.com/AceDataCloud/Nexior) ★407 · Vue — Consumer AI app for chat, image generation, video generation, and music creation powered by Ace Data Cloud APIs.
- [honwee/mynah](https://github.com/honwee/mynah) ★358 · Go — Mynah — self-hosted realtime digital human. One GPU, full admin console, Apache-2.0. 自己服务器上的实时数字人系统
- [0perationPrivacy/VoIP](https://github.com/0perationPrivacy/VoIP) ★303 · JavaScript — Web Base Telnyx/Twilio VoIP Interface enabling SMS, MMS and Voice calls using the providers API Keys and self-hosting the…
- [Mininglamp-OSS/octo-speech](https://github.com/Mininglamp-OSS/octo-speech) ★26 · Go — Intelligent speech-to-text microservice for OCTO — multi-engine ASR (Gemini, GPT, Qwen) with context-aware correction,…
- [shahnitav/Real-Time-Emotion-Recognition-Based-Music-Player](https://github.com/shahnitav/Real-Time-Emotion-Recognition-Based-Music-Player) ★15 · Python — Uses a CNN Model of 63.2% Accuracy to recognize emotion of a human from a live feed of a webcam and then using the result from…
- [SesameAILabs/ClearerVoice-Studio](https://github.com/SesameAILabs/ClearerVoice-Studio) ★7 · Python — An AI-Powered Speech Processing Toolkit and Open Source SOTA Pretrained Models, Supporting Speech Enhancement, Separation, and…
- [AnubhavChaturvedi-GitHub/enhance-speech](https://github.com/AnubhavChaturvedi-GitHub/enhance-speech) ★1 · Python — Clean up speech in audio and video on your own computer: remove noise and echo, split voice, music and background, and mix them…

### Server, Infra & HTTP (7)

- [caddyserver/caddy](https://github.com/caddyserver/caddy) ★80,510 · Go — Fast and extensible multi-platform HTTP/1-2-3 web server with automatic HTTPS
- [yhirose/cpp-httplib](https://github.com/yhirose/cpp-httplib) ★17,062 · C++ — A C++ header-only HTTP/HTTPS server and client library
- [yogeshojha/rengine](https://github.com/yogeshojha/rengine) ★9,035 · Python — reNgine is an automated reconnaissance framework for web applications with a focus on highly configurable streamlined recon…
- [SteveLTN/https-portal](https://github.com/SteveLTN/https-portal) ★4,681 · Ruby — A fully automated HTTPS server powered by Nginx, Let's Encrypt and Docker.
- [huggingface/Mongoku](https://github.com/huggingface/Mongoku) ★1,428 · Svelte — 🔥The Web-scale GUI for MongoDB
- [huggingface/xet-core](https://github.com/huggingface/xet-core) ★661 · Rust — xet client tech, used in huggingface_hub
- [ystemsrx/sql-to-ER](https://github.com/ystemsrx/sql-to-ER) ★196 · JavaScript — 【在线免费使用】 简单快速将SQL或DBML转换为美观的ER图（支持 Agent Skill）/ The best SQL to ER Diagram converter (Support Agent Skill).

### Video, Image & 3D (14)

- [tt-a1i/archify](https://github.com/tt-a1i/archify) ★114,523 · JavaScript — Turn any idea, plan, or codebase into an interactive diagram or one-page answer: 10 diagram types, Architecture Diagnosis, Story…
- [storytold/photocraft](https://github.com/storytold/photocraft) ★86,243 · Rust — PhotoCraft: An open-source photo editor written from scratch in pure Rust
- [hypit-ai/hypit](https://github.com/hypit-ai/hypit) ★33,637 · TypeScript — Clone any viral video with AI agents. Not just a script, the whole workflow: swap the face, the words, the B-roll, ship 100…
- [mutonby/openshorts](https://github.com/mutonby/openshorts) ★10,884 · Python — Open source AI clip generator: turns long videos into viral 9:16 shorts with AI moment detection, face tracking, subtitles and…
- [EL4CTEO/blender-skills](https://github.com/EL4CTEO/blender-skills) ★7,773 · Python — Professional Blender 5.3 workflows as Agent Skills for Claude Code, Codex, Gemini CLI, Copilot and Cursor: modeling, UVs, PBR,…
- [Vibha-Ramprakash/claude-video-effects](https://github.com/Vibha-Ramprakash/claude-video-effects) ★1,745 · Python — 56 free video effects for Claude Code: drop in a talking-head clip, type /effects orbit. Face tracking, behind-your-head layers.…
- [itsdecodingai/building-a-coding-agent-from-scratch-course](https://github.com/itsdecodingai/building-a-coding-agent-from-scratch-course) ★1,434 · Python — Learn harness engineering by building Claude Code from scratch. Free, open-source course: 8 articles, 6 videos, 1 codebase.
- [agentnativeinc/v2](https://github.com/agentnativeinc/v2) ★848 · Go — Version control for video projects made with coding agents
- [DirtyRacer1337/Jellyfin.Plugin.PhoenixAdult](https://github.com/DirtyRacer1337/Jellyfin.Plugin.PhoenixAdult) ★455 · C# — Jellyfin/Emby Metadata Provider for videos from multiple adult sites
- [yangtiming/Fast-SAM-3D-Body](https://github.com/yangtiming/Fast-SAM-3D-Body) ★444 · Python — [ECCV 2026] Fast SAM 3D Body: Accelerating SAM 3D Body for Real-Time Full-Body Human Mesh Recovery
- [OpenIPC/coupler](https://github.com/OpenIPC/coupler) ★126 — Seamless transition between video cameras firmware
- [videosdk-live/videosdk-rtc-react-native-sdk-example](https://github.com/videosdk-live/videosdk-rtc-react-native-sdk-example) ★34 · JavaScript — WebRTC based video conferencing SDK for React Native (Android / iOS)
- [AlbertPi-Git/Semantic-Recognized-Realtime-Camera-Style-Transfer](https://github.com/AlbertPi-Git/Semantic-Recognized-Realtime-Camera-Style-Transfer) ★7 · Python — Integration of human segmentation and real-time arbitrary style transfer to achieve real-time camera multi-style transfer
- [stoatworks-labs/receipt](https://github.com/stoatworks-labs/receipt) ★2 · C++ — Your clip printed on a thermal till roll, as an FFGL effect for Resolume: dithered, smeared with heat, pale where the supply…

## Annex — non-repo links from the source list

Organisation/profile pages, searches, documentation sites and apps referenced but not single repos (deduplicated).

- https://brahma-evo.netlify.app
- https://github.com/search?q=HunyuanVideo&type=repositories&p=1
- https://github.com/orgs/Tencent-Hunyuan/repositories
- https://github.com/orgs/unslothai/repositories
- https://github.com/orgs/firecrawl/repositories
- https://docs.videosdk.live
- https://github.com/honwee?tab=repositories
- https://lmstudio.ai
- https://github.com/ruvnet?tab=repositories
- https://github.com/orgs/LibreChat-AI/repositories
- https://github.com/orgs/monid-ai/repositories
- https://rengine.wiki/install/quick
- https://github.com/jonathantompson?tab=repositories
- https://github.com/orgs/nodejs/repositories
- https://github.com/AnubhavChaturvedi-GitHub?tab=repositories
- https://github.com/orgs/temporalio/repositories
- https://freemodel.in
- https://chantan.studio
- https://github.com/orgs/elevenlabs/repositories
- https://github.com/orgs/Mininglamp-OSS/repositories
- https://sms-api.domovina.ai/index.html
- https://github.com/search?q=opensms&type=repositories
- https://github.com/orgs/OpenIPC/repositories
- https://github.com/lipis?tab=repositories
- https://github.com/orgs/javinizer/repositories
- https://github.com/DirtyRacer1337?tab=repositories
- https://github.com/orgs/ThePornDatabase/repositories
- https://github.com/stoatworks-labs?tab=repositories
- https://stoatworks-labs.com
- https://rengine.wiki/getting-started/
- https://github.com/orgs/temporalio/repositor
- https://github.com/orgs/huggingface/repositories
- https://huggingface.co
- https://fmhy.net
- https://github.com/orgs/CopilotKit/repositories
- https://github.com/orgs/nocobase/repositories
- https://github.com/titechprabhasolutions?tab=repositories
- https://invent.kde.org/multimedia/haruna.git
- https://agensi.io/skills/sci-fi-ai-fa
- https://github.com/topics/agent-ide

---
Generated from `github.com` API metadata on 2026-12-27. Regenerate/refresh stars before relying on popularity signals.
