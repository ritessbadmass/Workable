# Workable: AI-Powered Interactive Reading Assistant 🎧📖

**Workable** is a multimodal reading platform designed to transform how we consume long-form documents. Built as part of the **NextLeap PM Fellowship**, it focuses on reducing cognitive load and "time-to-value" for deep, technical reading.

---

## 🛑 Project Status: Strategic Pivot
As of April 2026, I have made the strategic decision to **shelf Workable** and pivot my focus to a new project in the **Social Networking** space. 

### Why the Pivot?
While the core features of Workable are functional, I encountered a significant technical hurdle: **Image-based/Scanned PDFs**. Achieving 100% accuracy on 500-page scanned documents within the constraints of a Free Tier API (Gemini 1.5) required a level of resource optimization that hit a point of diminishing returns for a solo MVP.

### Key PM Learnings:
- **Resource Prioritization:** Learned to build tiered OCR pipelines (Flash vs. Pro) to manage API quotas.
- **Fail Fast:** Recognized when a technical hurdle requires a strategic pivot rather than just more engineering hours.
- **Technical Empathy:** Gained a deep understanding of the trade-offs between AI precision, latency, and cost.

---

## 🚀 The Problem: "Passive Reading Fatigue"
Most AI tools today focus on *summarization*—shortening the text. But summaries often lose the nuance required for deep learning. The real friction isn't the length of the document; it's the **cognitive load** of staying focused on static text for extended periods.

**Current hurdles:**
- **Passive consumption:** Reading 40+ pages of a PDF is mentally draining.
- **Context switching:** Leaving a document to search for a confusing term breaks focus.
- **Accessibility:** Static PDFs are difficult to consume on the go or for those with different learning styles.

---

## ✨ The Solution: Multimodal Interactive Loop
Workable moves beyond static reading by creating an **Interactive Listening** experience. It treats the document not as a file, but as a conversation.

### Key Features:
- **Audio-First Experience:** Instant, high-quality narration of any PDF. Listen while you skim, or consume while multitasking.
- **Contextual AI Explanations:** Highlight any complex jargon or concept. Workable uses **Gemini 2.0** and **Google Search Grounding** to provide real-time, verified explanations without leaving the app.
- **Intelligent OCR:** Robust processing for image-heavy or scanned PDFs, ensuring no content is left behind.
- **Zero-Latency UX:** Optimized for speed—audio starts in under 2 seconds, even for large documents, through intelligent micro-chunking and pre-fetching.

---

## 🛠️ Tech Stack
- **Frontend:** React 19, Vite, Tailwind CSS, Motion (for fluid UI transitions).
- **AI Engine:** Google Gemini API (OCR, TTS, and Contextual Chat).
- **PDF Engine:** PDF.js (for high-performance client-side rendering).
- **Backend:** Express (Node.js) for production asset serving.
- **Database/Auth:** Firebase (Firestore & Google Auth).

---

## 🧠 Product Thinking & PM Insights
This project was developed with a "Product-First" mindset:
1. **User Centricity:** Identified "Reading Fatigue" as a core pain point for researchers, students, and PMs.
2. **Technical Feasibility vs. UX:** Balanced the limitations of API rate limits with the need for near-instant audio playback through a custom batching and retry architecture.
3. **Market Fit Validation:** Designed for a "Comment BETA" launch strategy to validate intent and gather qualitative feedback from a targeted professional network.

---

## 🏁 Getting Started

### Prerequisites
- Node.js (v18+)
- A Google Gemini API Key

### Installation
1. Clone the repository:
   ```bash
   git clone https://github.com/your-username/workable.git
   cd workable
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Create a `.env` file and add your Gemini API key:
   ```env
   GEMINI_API_KEY=your_api_key_here
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```

---

## 📈 Roadmap
- [ ] **Collaborative Reading:** Shared annotations and "Reading Rooms."
- [ ] **Waitlist Integration:** Direct lead capture for a premium tier.
- [ ] **Mobile App:** Native iOS/Android experience for truly on-the-go consumption.

---

*Developed by [Your Name] during the NextLeap PM Fellowship (Cohort [X]).*
