# Background Remover

দুই পেজের সম্পূর্ণ প্রোডাকশন-রেডি ফ্রি ওয়েবসাইট:

| পেজ | URL | ইঞ্জিন |
| --- | --- | --- |
| **Free Image Background Remover** | `/removebg/` | `@imgly/background-removal` (ISNet মডেল) + `onnxruntime-web` — সব npm প্যাকেজ, ব্রাউজারেই চলে |
| **Design Editor** | `/` | IMG.LY CE.SDK + Background Removal প্লাগিন |

**কোনো পেইড API নেই** — মডেল ওয়েট প্রথমবার ডাউনলোড হয়ে ব্রাউজারের Cache Storage-এ জমা হয়,
তারপর সব প্রসেসিং সম্পূর্ণ অফলাইনে, ডিভাইসেই হয়। ছবি কোথাও আপলোড হয় না।

---

## ফিচার

### `/removebg/` — Online Free Image Background Remover
- এক ক্লিকে ব্যাকগ্রাউন্ড রিমুভ, **ব্যাচ প্রসেসিং** (একসাথে অনেক ছবি, ফোল্ডার সাপোর্ট)
- Subject টিউনিং (Person / Product / Animal / Logo), Quality (Ultra / Fast / Draft)
- **Brush editor**: erase / restore, সাইজ-হার্ডনেস, জুম, undo / redo
- এক্সপোর্ট: PNG / WebP / JPEG — transparent, solid, studio gradient, blur বা কাস্টম ইমেজ ব্যাকগ্রাউন্ড, drop / floor shadow
- Batch ZIP ডাউনলোড, HEIC কনভার্সন, ক্লিপবোর্ড পেস্ট, লোকাল হিস্ট্রি (IndexedDB)
- Compare slider + 1:1 ফুল রেজোলিউশন ইন্সপেক্টর

### `/` — Design Editor
- সম্পূর্ণ ডিজাইন এডিটর: টেমপ্লেট, টেক্সট, শেপ, স্টিকার, ফিল্টার, ক্রপ, লেয়ার ইত্যাদি
- Canvas মেনুতে BG Removal বাটন, PNG / JPEG এক্সপোর্ট, সিন (.scene) সেভ / ইমপোর্ট
- মোবাইল-ফ্রেন্ডলি UI, লোডিং ও এরর স্ক্রিন সহ

---

## প্রয়োজনীয়তা

| টুল | ভার্সন |
| --- | --- |
| Node.js | `20.19+` অথবা `22.12+` (Termux-এ `nodejs-lts` প্যাকেজ দিলেই হবে) |
| npm | Node.js-এর সাথেই আসে |
| Git | রিপো আপলোডের জন্য |

> নোট: এই প্রজেক্ট ইচ্ছাকৃতভাবে **Vite 7**-এ রাখা হয়েছে কারণ Vite 8-এর নতুন Rolldown
> বান্ডলারের native binary Termux (Android/Bionic libc) এ এখনো নির্ভরযোগ্যভাবে চলে না।
> Vite 7 esbuild + rollup ব্যবহার করে, যেগুলো Termux-এ নির্বিঘ্নে চলে।

---

## ১) Termux-এ রান করে পরীক্ষা করুন

```bash
# প্রয়োজনীয় প্যাকেজ ইনস্টল (একবারই)
pkg update && pkg upgrade
pkg install nodejs-lts git

# Node ভার্সন যাচাই (20.19+ / 22.12+ হতে হবে)
node -v

# প্রজেক্ট ফোল্ডারে ঢুকুন
cd ~
# (zip আনজিপ করে বা git clone করে ফোল্ডারটি নিন, ধরুন নাম RemoveBG)
cd RemoveBG

# ডিপেন্ডেন্সি ইনস্টল (প্রথমবার ~৫০০ MB জায়গা লাগতে পারে, ধৈর্য ধরুন)
npm install

# ডেভ সার্ভার চালু করুন
npm run dev
```

তারপর ফোনের Chrome ব্রাউজারে খুলুন: **http://localhost:5173**

> `vite.config.ts`-এ `host: true` দেওয়া আছে, তাই একই Wi-Fi-র অন্য ডিভাইস থেকেও
> টার্মিনালে দেখানো `Network:` অ্যাড্রেস দিয়ে খোলা যাবে (যেমন `http://192.168.x.x:5173`)।

### প্রোডাকশন বিল্ড লোকালি পরীক্ষা

```bash
npm run build     # dist/ ফোল্ডারে ফাইনাল ফাইল তৈরি হবে
npm run preview   # http://localhost:4173 এ বিল্ড প্রিভিউ দেখুন
```

### টাইপ চেক (ঐচ্ছিক)

```bash
npm run check:syntax
```

---

## ২) GitHub রিপোজিটরিতে আপলোড করুন

```bash
cd ~/RemoveBG

git init
git add .
git commit -m "Production-ready background remover"

# নতুন রিপো তৈরি করে remote যোগ করুন (GitHub-এ রিপো তৈরি করার পর)
git remote add origin https://github.com/<আপনার-ইউজারনেম>/RemoveBG.git
git branch -M main
git push -u origin main
```

> GitHub অ্যাকাউন্ট ভেরিফাই করতে পাসওয়ার্ডের বদলে **Personal Access Token**
> লাগবে: GitHub → Settings → Developer settings → Personal access tokens →
> Generate (repo scope)। পুরোনো রিপো আপডেট করলে শুধু `git add . && git commit -m "..." && git push` দিন।

`.gitignore` ফাইলে `node_modules/`, `dist/`, `.env` ইত্যাদি বাদ দেওয়া আছে — এগুলো রিপোতে যাবে না, এটাই ঠিক।

---

## ৩) Cloudflare Pages-এ ডিপ্লয় করুন

1. [Cloudflare Dashboard](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → GitHub-এ লগইন করে আপনার `RemoveBG` রিপো সিলেক্ট করুন।
2. **Build settings:**
   - Framework preset: `Vite` (অথবা None)
   - Build command: `npm run build`
   - Build output directory: `dist`
3. **Environment variables** (Production এবং Preview — দুই জায়গাতেই) সেট করুন:

   | Variable | Value | কেন |
   | --- | --- | --- |
   | `NODE_VERSION` | `22` | Cloudflare-এর ডিফল্ট Node পুরোনো হলে build fail করে; Vite-এর জন্য 20.19+/22.12+ দরকার |
   | `VITE_CESDK_LICENSE` | (আপনার IMG.LY লাইসেন্স কী) | ঐচ্ছিক — না দিলে ট্রায়াল ওয়াটারমার্ক দেখাবে |

4. **Save and Deploy** চাপুন। কয়েক মিনিটে সাইট লাইভ হবে: `https://<প্রজেক্ট-নাম>.pages.dev`

পরবর্তীতে `git push` করলেই Cloudflare স্বয়ংক্রিয়ভাবে নতুন build ডিপ্লয় করে দেবে।

### একটি গুরুত্বপূর্ণ টেকনিক্যাল নোট

`public/_headers` ফাইলটি প্রতিটি রেসপন্সে `Cross-Origin-Opener-Policy: same-origin` ও
`Cross-Origin-Embedder-Policy: require-corp` হেডার যোগ করে। ব্যাকগ্রাউন্ড রিমুভাল AI
মডেল multi-threaded WASM-এ চলে, যার জন্য **SharedArrayBuffer** লাগে — এবং সেটা এই দুই
হেডার ছাড়া ব্রাউজার দেয় না। হেডার ছাড়া ডিপ্লয় করলে ফিচার কাজ করবে, কিন্তু অনেক ধীরে
(সিঙ্গেল-থ্রেড ফলব্যাক)। তাই এই ফাইলটি মুছবেন না।

---

## লাইসেন্স কী (ঐচ্ছিক)

- লাইসেন্স ছাড়া অ্যাপ ট্রায়াল মোডে চলে — সব ফিচার কাজ করে, শুধু এক্সপোর্টে IMG.LY ওয়াটারমার্ক আসে।
- লাইসেন্স কী থাকলে: লোকালি প্রজেক্ট রুটে `.env.local` ফাইল বানান (`.env.example` কপি করুন) এবং
  `VITE_CESDK_LICENSE=আপনার-কী` লিখুন। Cloudflare-এ উপরের টেবিলমতো environment variable দিন।
- কী পেতে: [img.ly/pricing](https://img.ly/pricing) অথবা ফ্রি ট্রায়াল লাইসেন্স।

---

## প্রজেক্ট স্ট্রাকচার (ভবিষ্যতে এডিটের জন্য)

```
├── index.html              # Design editor পেজ ("/") + লোডিং/এরর ওভারলে
├── index.ts                # এডিটর এন্ট্রি: এডিটর তৈরি, লাইসেন্স, এরর হ্যান্ডলিং
├── browser.ts              # মূল প্লাগিন: ডিজাইন এডিটর + BG রিমুভাল সেটআপ + ডেমো সিন
├── styles.css              # এডিটর পেজের গ্লোবাল স্টাইল
├── env.d.ts                # Vite env টাইপ (VITE_CESDK_LICENSE)
├── vite.config.ts          # MPA build + COOP/COEP হেডার সহ dev/preview সার্ভার
├── tsconfig.json / tsconfig.base.json
├── .env.example            # লাইসেন্স ভ্যারিয়েবলের টেমপ্লেট
├── public/
│   ├── _headers            # Cloudflare Pages হেডার (SharedArrayBuffer-এর জন্য জরুরি)
│   └── favicon.svg
├── removebg/               # Free Background Remover পেজ ("/removebg/")
│   ├── index.html          # মার্কআপ (SEO title, meta description সহ)
│   ├── style.css           # পেজের স্টাইল
│   └── main.js             # সব লজিক: imgly engine, ব্যাচ কিউ, brush editor, এক্সপোর্ট, ZIP
└── design-editor/          # CE.SDK "Design Editor" কনফিগারেশন
    ├── plugin.ts           # মূল কনফিগ প্লাগিন
    ├── features.ts         # কোন ফিচার on/off
    ├── actions.ts          # সেভ/এক্সপোর্ট/ইমপোর্ট অ্যাকশন
    ├── settings.ts         # ইঞ্জিন সেটিংস (স্ন্যাপিং, রং, টাচ ইত্যাদি)
    ├── i18n.ts             # অনুবাদ/লেবেল
    ├── keyboard/           # কীবোর্ড শর্টকাট
    └── ui/                 # নেভিগেশন বার, ডক, ক্যানভাস মেনু, ইন্সপেক্টর, প্যানেল
```

### দ্রুত কাস্টমাইজেশন গাইড

- **Removebg পেজের লেখা/ডিজাইন বদলাতে:** `removebg/index.html` ও `removebg/style.css`।
- **AI মডেল বদলাতে:** `removebg/main.js`-এ `const MODEL = 'isnet_fp16'` —
  বিকল্প: `'isnet'` (সবচেয়ে নিখুঁত, বড়), `'isnet_quint8'` (সবচেয়ে ছোট, দ্রুত)।
- **ডেমো ছবি/লোগো বদলাতে:** `browser.ts`-এ `sample_4.jpg` / `imgly_logo.jpg` URL বদলান।
- **পেজের সাইজ বদলাতে:** `browser.ts`-এ `scene.create`-এর `width`/`height`।
- **UI বাটন যোগ/বাদ:** `design-editor/ui/` ফোল্ডারের সেটিংস।
- **লাইব্রেরি/অ্যাসেট:** `browser.ts`-এর asset source প্লাগিন লিস্ট ও `design-editor/ui/dock.ts`।

---

## সমস্যা নির্ণয়

| সমস্যা | সমাধান |
| --- | --- |
| `npm install` ব্যর্থ / ভার্সন এরর | `node -v` দেখুন — 20.19+/22.12+ লাগবে; Termux-এ `pkg install nodejs-lts` |
| এডিটর লোড হয় না, কালো স্ক্রিন | ইন্টারনেট দরকার (CE.SDK অ্যাসেট CDN থেকে আসে); ব্রাউজার কনসোলে এরর দেখুন |
| `/removebg/`-এ প্রথম রিমুভ ধীর | প্রথমবার ~৪৪ MB মডেল ডাউনলোড হয় (একবারই); পরেরবার Cache থেকে তাৎক্ষণিক |
| ব্যাকগ্রাউন্ড রিমুভ প্রতিবার ধীর | `_headers` ডিপ্লয় হয়েছে কিনা দেখুন (multi-thread WASM এর জন্য লাগে) |
| Cloudflare build fail | `NODE_VERSION=22` env variable দেওয়া আছে কিনা দেখুন |
| এডিটর এক্সপোর্টে ওয়াটারমার্ক | ট্রায়াল মোড; `VITE_CESDK_LICENSE` সেট করুন (removebg পেজে কোনো ওয়াটারমার্ক নেই) |

---

## লাইসেন্স নোট

- `@imgly/background-removal` / `@imgly/plugin-background-removal-web`: AGPL-3.0 (সম্পূর্ণ ফ্রি,
  open source; লাইব্রেরি নিজে পরিবর্তন করে হোস্ট করলে সেই পরিবর্তন ওপেন রাখতে হবে)।
- ISNet মডেল ওয়েট img.ly-র ফ্রি পাবলিক CDN থেকে আসে — কোনো API key বা পেমেন্ট নেই।
- CE.SDK (design editor পেজ) IMG.LY-র লাইসেন্সিং ফলো করে — লাইসেন্স কী ছাড়া ট্রায়াল
  ওয়াটারমার্ক সহ চলে। `/removebg/` পেজের সাথে এর কোনো সম্পর্ক নেই।
