# ⚡ InteractUp Nexus — Reimagined Student Leadership & Stage Ecosystem

Built for the **InteractUp Nexus National Hackathon 2026** (Website Reimagination Challenge).

## 🚀 What's New in This Reimagination
- **🌐 Interactive 3D Student Network Globe:** Touch/drag 3D HTML5 Canvas wireframe globe highlighting live hubs across Delhi, Bangalore, Mumbai, and 45+ campuses.
- **🧭 3-Question "Find Your Circle" Path Matcher:** Dynamically recommends the right InteractUp track (*Impromptu Debates*, *Soft-Skills Casing*, *Connect Circle Wellness*, or *University Immersion*).
- **🎤 Live 2-Minute AI Stage Simulator:** Interactive 2-minute countdown timer, surprise debate topic spinner, and real-time AI public speaking mentor feedback.
- **🏆 Complete Events & Summits Hub:** Showcases *Impromptu Debates*, *SIGNAL Critical Thinking*, *Mock TEDx & Shark Tank*, *Connect Circle Mixers*, and *Mrs. Shweta Shukla's 4-Seat Fluency Pods*.
- **🏛️ University Immersion Cohort Estimator:** Real-time interactive slider calculator for 2–7 day campus leadership cohorts (20–150 students).

## 🛠️ Tech Stack
- **Frontend:** HTML5, CSS3 (Glassmorphic Dark UI), Vanilla JS, HTML5 3D Canvas Engine
- **Backend:** Node.js, Express
- **AI Mentor:** Particle AI (`particle-ai/particle-1:free` via Hack Club AI Proxy)

## ⚙️ Local Setup
1. Clone the repository:
   ```bash
   git clone https://github.com/sammugames/interactup-nexus.git
   cd interactup-nexus
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env` and add your API key:
   ```env
   HACKCLUB_AI_KEY=your_api_key_here
   PORT=4000
   ```
4. Run the app:
   ```bash
   npm start
   ```
