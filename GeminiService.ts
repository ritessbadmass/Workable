
import { GoogleGenAI, Modality } from "@google/genai";

const getApiKey = () => {
  const sources = [
    (import.meta as any).env?.VITE_MY_API_KEY,
    (import.meta as any).env?.VITE_GEMINI_API_KEY,
    typeof process !== 'undefined' ? process.env?.MY_API_KEY : null,
    typeof process !== 'undefined' ? process.env?.GEMINI_API_KEY : null,
  ];
  
  for (const key of sources) {
    if (typeof key === 'string' && key.trim() !== "" && 
        key !== "YOUR_GEMINI_API_KEY" && key !== "MY_GEMINI_API_KEY") {
      return key;
    }
  }
  return "";
};

const ai = new GoogleGenAI({ apiKey: getApiKey() });

export async function extractTextFromImage(base64Image: string, highPrecision: boolean = false): Promise<string> {
  console.log(`GeminiService: extractTextFromImage (${highPrecision ? 'Pro' : 'Flash Lite'}) called`);
  
  try {
    const response = await ai.models.generateContent({
      model: highPrecision ? "gemini-3.1-pro-preview" : "gemini-3-flash-preview",
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: "image/png", data: base64Image } },
            { text: "Transcribe this textbook page. Ignore watermarks. Use LaTeX for all mathematical expressions and formulas. Output ONLY the transcribed content verbatim." },
          ],
        },
      ],
      config: {
        systemInstruction: "You are an expert OCR engine specializing in STEM textbooks. Extract text and math verbatim. Ignore diagonal watermarks and background noise. Focus on the primary content. Ensure all mathematical notation is correctly formatted in LaTeX.",
        temperature: 0,
      }
    });

    return response.text || "";
  } catch (error) {
    console.error("Gemini OCR Error:", error);
    throw error;
  }
}

export async function generateSpeech(text: string): Promise<string> {
  const cleanText = text.replace(/[*#]/g, '').replace(/\s+/g, ' ').trim();
  if (!cleanText) return "";

  try {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text: `Say clearly and professionally: ${cleanText}` }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Kore' },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    return base64Audio || "";
  } catch (error) {
    console.error("Gemini TTS Error:", error);
    throw error;
  }
}

export async function explainTopic(topic: string, context: string): Promise<{ text: string; sources: any[] }> {
  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: `Explain "${topic}" based on this context: ${context.substring(0, 8000)}`,
      config: {
        systemInstruction: "You are a helpful tutor. Explain topics simply and clearly using the provided context.",
      }
    });

    return { text: response.text || "I couldn't generate an explanation.", sources: [] };
  } catch (error) {
    console.error("Gemini Explain Error:", error);
    throw error;
  }
}

export async function chatWithDocument(message: string, history: any[], context: string) {
  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: `Context: ${context.substring(0, 8000)}\n\nUser: ${message}`,
      config: {
        systemInstruction: "You are a helpful assistant. Answer questions based on the provided context.",
      }
    });

    return response.text || "I'm sorry, I couldn't process that request.";
  } catch (error) {
    console.error("Gemini Chat Error:", error);
    throw error;
  }
}

// In-memory vector store for RAG (Frontend)
interface VectorEntry {
  embedding: number[];
  text: string;
  pageNumber: number;
}
const vectorStore: Record<string, VectorEntry[]> = {};

function cosineSimilarity(vecA: number[], vecB: number[]) {
  let dotProduct = 0;
  let mA = 0;
  let mB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    mA += vecA[i] * vecA[i];
    mB += vecB[i] * vecB[i];
  }
  return dotProduct / (Math.sqrt(mA) * Math.sqrt(mB));
}

export async function indexDocument(
  documentId: string, 
  chunks: { text: string; pageNumber: number }[], 
  onProgress?: (count: number) => void,
  signal?: AbortSignal
) {
  const batchSize = 20;
  let indexedCount = 0;

  for (let i = 0; i < chunks.length; i += batchSize) {
    if (signal?.aborted) throw new Error("Indexing aborted");
    
    const batch = chunks.slice(i, i + batchSize);
    
    const embedResult = await ai.models.embedContent({
      model: "gemini-embedding-2-preview",
      contents: batch.map(c => c.text)
    });

    const entries: VectorEntry[] = embedResult.embeddings.map((emb, idx) => ({
      embedding: emb.values,
      text: batch[idx].text,
      pageNumber: batch[idx].pageNumber
    }));

    if (i === 0 || !vectorStore[documentId]) {
      vectorStore[documentId] = entries;
    } else {
      vectorStore[documentId].push(...entries);
    }

    indexedCount += batch.length;
    if (onProgress) onProgress(indexedCount);

    if (i + batchSize < chunks.length) {
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }

  return { status: "success", count: indexedCount };
}

export async function searchDocument(documentId: string, query: string, topK: number = 5): Promise<{ text: string; pageNumber: number; score: number }[]> {
  if (!documentId || !query || !vectorStore[documentId]) {
    return [];
  }

  const embedResult = await ai.models.embedContent({
    model: "gemini-embedding-2-preview",
    contents: [query]
  });

  const queryEmbedding = embedResult.embeddings[0].values;
  const results = vectorStore[documentId]
    .map(entry => ({
      text: entry.text,
      pageNumber: entry.pageNumber,
      score: cosineSimilarity(queryEmbedding, entry.embedding)
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return results;
}
