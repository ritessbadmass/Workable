import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import { 
  Play, 
  Pause, 
  StopCircle, 
  MessageSquare, 
  Upload, 
  ChevronLeft, 
  ChevronRight, 
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  ArrowLeft,
  ArrowRight,
  Loader2, 
  Volume2, 
  VolumeX, 
  Search,
  RefreshCcw,
  BookOpen,
  Library,
  Save,
  Download,
  Highlighter,
  LogOut,
  LogIn,
  Trash2,
  FileText,
  Hash,
  AlertCircle,
  Brain,
  GraduationCap,
  FileX,
  Mic,
  MicOff,
  X,
  Github
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { processPdf, PdfPage, getPageImage, getPageText, getPageDisplayImage } from './services/PdfProcessor';
import { 
  generateSpeech, 
  explainTopic, 
  chatWithDocument, 
  extractTextFromImage,
  indexDocument,
  searchDocument
} from './services/GeminiService';
import { speechService } from './services/SpeechService';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { 
  auth, 
  db, 
  signIn, 
  signOut, 
  LibraryItem, 
  handleFirestoreError, 
  OperationType 
} from './firebase';
import { 
  onAuthStateChanged, 
  User 
} from 'firebase/auth';
import { 
  collection, 
  query, 
  where, 
  orderBy, 
  onSnapshot, 
  addDoc, 
  updateDoc, 
  doc, 
  deleteDoc, 
  serverTimestamp,
  Timestamp
} from 'firebase/firestore';

function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("markdown-content", className)}>
      <ReactMarkdown 
        remarkPlugins={[remarkMath]} 
        rehypePlugins={[rehypeKatex]}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface Chunk {
  text: string;
  pageNumber: number;
  hasImage: boolean;
}

// Speech Recognition Type Definitions
declare global {
  interface Window {
    SpeechRecognition: any;
    webkitSpeechRecognition: any;
    aistudio: {
      hasSelectedApiKey: () => Promise<boolean>;
      openSelectKey: () => Promise<void>;
    };
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [showLibrary, setShowLibrary] = useState(false);
  const [currentDocId, setCurrentDocId] = useState<string | null>(null);
  const [currentFileName, setCurrentFileName] = useState<string | null>(null);
  const [highlights, setHighlights] = useState<string[]>([]);
  
  const [pdfPages, setPdfPages] = useState<PdfPage[]>([]);
  const [currentChunkIndex, setCurrentChunkIndex] = useState(0);
  const [pageChunks, setPageChunks] = useState<Record<number, Chunk[]>>({});
  
  const chunks = useMemo(() => {
    const sortedPageNums = Object.keys(pageChunks).map(Number).sort((a, b) => a - b);
    return sortedPageNums.flatMap(p => pageChunks[p]);
  }, [pageChunks]);

  const [currentPageImage, setCurrentPageImage] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStatus, setProcessingStatus] = useState<string>('');
  const [isExplaining, setIsExplaining] = useState(false);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [userInput, setUserInput] = useState('');
  const [isMuted, setIsMuted] = useState(false);
  const [assistantSpeed, setAssistantSpeed] = useState(1.0);
  const [isAssistantPaused, setIsAssistantPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAudioLoading, setIsAudioLoading] = useState(false);
  const [showNavigation, setShowNavigation] = useState(false);
  const [showAssistant, setShowAssistant] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPageInput, setCurrentPageInput] = useState('');
  const [targetPage, setTargetPage] = useState<number | null>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const activeItemRef = useRef<any>(null);


  // Highlight text helper
  const highlightText = (text: string, query: string) => {
    if (!query) return text;
    const parts = text.split(new RegExp(`(${query})`, 'gi'));
    return (
      <span>
        {parts.map((part, i) => 
          part.toLowerCase() === query.toLowerCase() ? (
            <mark key={i} className="bg-emerald-500/30 text-emerald-200 rounded-sm px-0.5">{part}</mark>
          ) : (
            <span key={i}>{part}</span>
          )
        )}
      </span>
    );
  };
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [processedPages, setProcessedPages] = useState<Set<number>>(new Set());
  const [numPages, setNumPages] = useState(0);
  const [isListening, setIsListening] = useState(false);
  const [isConversationMode, setIsConversationMode] = useState(false);
  const [expandedPages, setExpandedPages] = useState<Set<number>>(new Set());
  const [isQuotaExceeded, setIsQuotaExceeded] = useState(false);
  const isProcessingRef = useRef(false);
  const pdfDocRef = useRef<any>(null);
  const lastInteractionTime = useRef<number>(Date.now());

  const cleanExtractedText = (text: string) => {
    if (!text) return "";
    // Only remove the most obvious watermark strings to avoid over-filtering
    return text
      .replace(/downloaded\s+from\s+jeemain\.guru/gi, '')
      .replace(/www\.jeemain\.guru/gi, '')
      .replace(/jeemain\.guru/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  };

  // Effect to handle window-based background processing
  useEffect(() => {
    if (!pdfDocRef.current || isProcessingRef.current || isConversationMode) return;

    const currentPage = targetPage || chunks[currentChunkIndex]?.pageNumber || 1;
    const windowSize = 10; 
    const pagesToProcess: number[] = [];

    // Prioritize current page if not processed
    if (!processedPages.has(currentPage)) {
      pagesToProcess.push(currentPage);
    }

    // Then prioritize next few pages
    for (let i = currentPage + 1; i <= Math.min(currentPage + windowSize, numPages); i++) {
      if (!processedPages.has(i)) {
        pagesToProcess.push(i);
      }
    }

    if (pagesToProcess.length === 0) return;

    const processNextBatch = async () => {
      if (isProcessingRef.current) return;
      
      isProcessingRef.current = true;
      
      const pageNumber = pagesToProcess[0];
      
      try {
        const imageData = await getPageImage(pdfDocRef.current, pageNumber);
        const { text: textLayer } = await getPageText(pdfDocRef.current, pageNumber);
        let text = "";
        let isOcr = false;
        
        // Smart Extraction: Only use OCR if text layer is empty or looks like a watermark
        const cleanedTextLayer = cleanExtractedText(textLayer);
        
        // Lower threshold for "fast" page turning - if we have any decent text, show it immediately
        if (cleanedTextLayer.length < 50 && imageData) {
          try {
            let visionText = await extractTextFromImage(imageData, false); // Use Flash first
            let cleanedVision = cleanExtractedText(visionText);
            
            // Retry with Pro if Flash fails to extract significant content
            if (cleanedVision.length < 50) {
              visionText = await extractTextFromImage(imageData, true); // Use Pro
              cleanedVision = cleanExtractedText(visionText);
            }
            
            if (cleanedVision.length > 0) {
              text = cleanedVision;
              isOcr = true;
            } else {
              text = cleanedTextLayer;
            }
          } catch (e) {
            text = cleanedTextLayer;
          }
        } else {
          text = cleanedTextLayer;
        }
        
        const newPage: PdfPage = { pageNumber, text, hasImage: isOcr };

        setPdfPages(prev => {
          const updated = [...prev.filter(p => p.pageNumber !== pageNumber), newPage].sort((a, b) => a.pageNumber - b.pageNumber);
          
          // Update chunks for this specific page
          const newChunks = splitPageIntoChunks(newPage);
          setPageChunks(prevChunks => ({
            ...prevChunks,
            [pageNumber]: newChunks.length > 0 ? newChunks : [{ text: "[No text could be extracted from this page]", pageNumber, hasImage: false }]
          }));
          
          return updated;
        });

        setProcessedPages(prev => {
          const next = new Set(prev);
          next.add(pageNumber);
          return next;
        });

        // Significant delay between single page extractions
        await new Promise(resolve => setTimeout(resolve, isOcr ? 5000 : 1000));
      } catch (e: any) {
        console.error("Background processing error:", e);
      } finally {
        isProcessingRef.current = false;
      }
    };

    processNextBatch();
  }, [pdfDocRef.current, currentChunkIndex, processedPages, numPages, isConversationMode]);

  const registerInteraction = useCallback(() => {
    lastInteractionTime.current = Date.now();
  }, []);

  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  const lastScrolledPage = useRef<number | null>(null);
  useEffect(() => {
    const currentPage = chunks[currentChunkIndex]?.pageNumber;
    if (currentPage !== undefined) {
      const isSearchActive = !!searchQuery;
      const pageChanged = currentPage !== lastScrolledPage.current;
      
      // In search mode, we scroll to every chunk. In page mode, only when page changes.
      const shouldScroll = isSearchActive || pageChanged;
      
      if (activeItemRef.current && shouldScroll) {
        activeItemRef.current.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
        lastScrolledPage.current = currentPage;
      }
    }
  }, [currentChunkIndex, chunks, searchQuery]);

  useEffect(() => {
    const savedTheme = localStorage.getItem('theme') as 'dark' | 'light';
    if (savedTheme) setTheme(savedTheme);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('theme', theme);
  }, [theme]);

  const toggleTheme = () => setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  
  const completeOnboarding = () => {
    localStorage.setItem('hasSeenOnboarding', 'true');
  };

  const handleHighlightCurrent = useCallback(() => {
    const chunk = chunks[currentChunkIndex];
    if (!chunk || highlights.includes(chunk.text)) return;
    setHighlights(prev => [...prev, chunk.text]);
    
    // Auto-save to Firestore if document is in library
    if (currentDocId) {
      const docRef = doc(db, 'library', currentDocId);
      updateDoc(docRef, {
        highlights: [...highlights, chunk.text],
        updatedAt: serverTimestamp()
      }).catch(err => handleFirestoreError(err, OperationType.UPDATE, `library/${currentDocId}`));
    }
  }, [chunks, currentChunkIndex, highlights, currentDocId]);

  const handleStopAndAsk = useCallback(() => {
    setIsPlaying(false);
    setIsExplaining(true);
    setShowAssistant(true);
    nativeSpeechService.cancel();
    speechService.cancel();
    if (audioRef.current) audioRef.current.pause();
    
    setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
  }, []);

  const resumeReading = useCallback(() => {
    setIsExplaining(false);
    setIsPlaying(true);
    speechService.cancel();
    setIsAssistantPaused(false);
  }, []);

  const currentChunkRef = useRef<HTMLDivElement>(null);
  const contentScrollRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);
  const lastPageNumberRef = useRef<number | null>(null);
  const lastSpokenText = useRef<string>("");

  // Native Speech Service for zero-latency reading
  const nativeSpeechService = {
    speak: (text: string, options: { onEnd?: () => void; rate?: number }) => {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = options.rate || 1.0;
      utterance.onend = () => options.onEnd?.();
      window.speechSynthesis.speak(utterance);
    },
    cancel: () => window.speechSynthesis.cancel(),
    get isSpeaking() { return window.speechSynthesis.speaking; }
  };

  // Auth Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        setLibrary([]);
        setShowLibrary(false);
      }
    });
    return () => unsubscribe();
  }, []);

  // Library Listener
  useEffect(() => {
    if (!user) return;
    const q = query(
      collection(db, 'library'),
      where('uid', '==', user.uid),
      orderBy('createdAt', 'desc')
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as LibraryItem));
      setLibrary(items);
    }, (err) => handleFirestoreError(err, OperationType.LIST, 'library'));
    return () => unsubscribe();
  }, [user]);

  const toggleListening = () => {
    setError(null);
    if (isListening) {
      recognitionRef.current?.stop();
    } else {
      if (!recognitionRef.current) {
        return;
      }
      setIsListening(true);
      recognitionRef.current.start();
    }
  };

  // Split a single page into reasonable chunks for TTS
  const splitPageIntoChunks = (page: PdfPage, maxChars = 2000): Chunk[] => {
    if (!page.text || page.text.trim() === "") return [];
    
    const chunks: Chunk[] = [];
    const paragraphs = page.text.split(/\n\s*\n/);
    let currentChunkText = "";

    paragraphs.forEach(paragraph => {
      if (paragraph.length > maxChars) {
        const sentences = paragraph.match(/[^.!?]+[.!?]+(?:\s|$)/g) || [paragraph];
        sentences.forEach(sentence => {
          if ((currentChunkText + sentence).length > maxChars) {
            if (currentChunkText) chunks.push({ text: currentChunkText.trim(), pageNumber: page.pageNumber, hasImage: page.hasImage });
            currentChunkText = sentence;
          } else {
            currentChunkText += sentence;
          }
        });
      } else {
        if ((currentChunkText + paragraph).length > maxChars) {
          if (currentChunkText) chunks.push({ text: currentChunkText.trim(), pageNumber: page.pageNumber, hasImage: page.hasImage });
          currentChunkText = paragraph;
        } else {
          currentChunkText += (currentChunkText ? "\n\n" : "") + paragraph;
        }
      }
    });
    
    if (currentChunkText) {
      chunks.push({ text: currentChunkText.trim(), pageNumber: page.pageNumber, hasImage: page.hasImage });
    }
    
    return chunks;
  };

  const saveToLibrary = async () => {
    if (!user || pdfPages.length === 0) return;
    try {
      const newItem: Omit<LibraryItem, 'id'> = {
        uid: user.uid,
        title: pdfPages[0]?.text.substring(0, 50) || "Untitled Document",
        fileName: "document.pdf",
        currentChunkIndex,
        highlights,
        createdAt: serverTimestamp() as Timestamp,
        updatedAt: serverTimestamp() as Timestamp
      };
      const docRef = await addDoc(collection(db, 'library'), newItem);
      setCurrentDocId(docRef.id);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'library');
    }
  };

  const loadFromLibrary = async (item: LibraryItem) => {
    setIsProcessing(true);
    setShowLibrary(false);
    try {
      // In a real app, we'd fetch the PDF data here. 
      // For this demo, we'll assume the user needs to re-upload if data is missing,
      // but we'll restore the progress and highlights.
      setCurrentDocId(item.id || null);
      setCurrentChunkIndex(item.currentChunkIndex || 0);
      setHighlights(item.highlights || []);
      // If we had the text stored, we'd setChunks here.
      // Since we don't store full text in Firestore for this demo (1MB limit),
      // we'll prompt the user to re-upload if chunks are empty.
      if (chunks.length === 0) {
        setError("Please re-upload the PDF to continue reading. Your progress and highlights are saved.");
      }
    } finally {
      setIsProcessing(false);
    }
  };

  // Update current page image when chunk changes
  useEffect(() => {
    if (chunks.length > 0 && pdfDocRef.current) {
      const pageNumber = chunks[currentChunkIndex]?.pageNumber;
      if (pageNumber && pageNumber !== lastPageNumberRef.current) {
        lastPageNumberRef.current = pageNumber;
        getPageDisplayImage(pdfDocRef.current, pageNumber).then(img => {
          if (img) setCurrentPageImage(img);
        });
      }
    }
  }, [currentChunkIndex, chunks]);

  const onDrop = useCallback(async (acceptedFiles: File[]) => {
    const file = acceptedFiles[0];
    if (!file) return;

    setIsProcessing(true);
    setProcessingStatus("Reading PDF structure...");
    setError(null);
    setCurrentFileName(file.name);
    try {
      console.log("Starting PDF processing for file:", file.name);
      const { pdf, numPages: totalPages } = await processPdf(file);
      setNumPages(totalPages);
      pdfDocRef.current = pdf;
      console.log(`PDF loaded. Pages: ${totalPages}`);
      
      if (totalPages === 0) {
        throw new Error("This PDF appears to be empty.");
      }

      setProcessingStatus(`Found ${totalPages} pages. Preparing for OCR...`);
      
      // Process only the first page sequentially
      const firstPageNumber = 1;
      setProcessingStatus(`Processing page 1 of ${totalPages}...`);
      
      const imageData = await getPageImage(pdf, firstPageNumber);
      const { text: textLayer } = await getPageText(pdf, firstPageNumber);
      let firstPageText = "";
      let ocrPerformed = false;
      
      if (imageData) {
        try {
          setProcessingStatus(`Analyzing page 1...`);
          let visionText = await extractTextFromImage(imageData, false); // Try Flash first
          let cleanedVision = cleanExtractedText(visionText);
          
          // If Flash returns very little, retry with Pro for high precision
          if (cleanedVision.length < 50 && imageData) {
            setProcessingStatus(`Retrying with high precision...`);
            visionText = await extractTextFromImage(imageData, true); // Use Pro
            cleanedVision = cleanExtractedText(visionText);
          }
          
          if (cleanedVision.length > 0) {
            firstPageText = cleanedVision;
            ocrPerformed = true;
          } else {
            firstPageText = cleanExtractedText(textLayer);
          }
        } catch (e) {
          firstPageText = cleanExtractedText(textLayer);
        }
      } else {
        firstPageText = cleanExtractedText(textLayer);
      }
      
      const firstPage: PdfPage = { pageNumber: firstPageNumber, text: firstPageText, hasImage: ocrPerformed };
      setPdfPages([firstPage]);
      setProcessedPages(new Set([1]));
      
      const firstChunks = splitPageIntoChunks(firstPage);
      setPageChunks({ [1]: firstChunks.length > 0 ? firstChunks : [{ text: "[No text could be extracted]", pageNumber: 1, hasImage: false }] });
      
      setCurrentChunkIndex(0);
      setIsProcessing(false); 
      setProcessingStatus("");
      setShowNavigation(true);
      
      // The background processing will be handled by a separate useEffect monitoring current page
    } catch (err: any) {
      console.error("PDF Processing Error:", err);
      setError(err?.message || "Failed to process PDF. Please check if the file is valid and try again.");
      setIsProcessing(false);
      setProcessingStatus("");
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({ 
    onDrop, 
    accept: { 'application/pdf': ['.pdf'] },
    multiple: false 
  } as any);

  const playCurrentChunk = () => {
    if (currentChunkIndex >= chunks.length || isMuted || isExplaining) return;

    const chunk = chunks[currentChunkIndex];
    if (!chunk) return;

    // Avoid restarting the same text if it's already playing
    if (lastSpokenText.current === chunk.text && nativeSpeechService.isSpeaking) return;
    lastSpokenText.current = chunk.text;

    nativeSpeechService.speak(chunk.text, {
      rate: 1.05,
      onEnd: () => {
        if (isPlaying && !isExplaining) {
          setCurrentChunkIndex(prev => prev + 1);
        }
      }
    });
  };

  useEffect(() => {
    if (isPlaying && !isExplaining) {
      if (currentChunkIndex < chunks.length) {
        playCurrentChunk();
      }
    } else {
      nativeSpeechService.cancel();
      lastSpokenText.current = "";
    }
  }, [isPlaying, currentChunkIndex, isExplaining, chunks.length]);

  // Separate effect for unmount cleanup
  useEffect(() => {
    return () => {
      nativeSpeechService.cancel();
      speechService.cancel();
    };
  }, []);

  const handleExplain = async (topic: string) => {
    registerInteraction();
    await new Promise(resolve => setTimeout(resolve, 500));
    const currentChunkText = chunks[currentChunkIndex]?.text || '';
    const docId = currentDocId || currentFileName || "temp-doc";
    
    let globalContext = "";
    if (topic === "Deep Dive") {
      try {
        const searchResults = await searchDocument(docId, currentChunkText.substring(0, 200));
        globalContext = searchResults.map(r => `[Page ${r.pageNumber}]: ${r.text}`).join('\n\n');
      } catch (e) {
        console.error("Deep Dive search failed", e);
      }
    } else {
      globalContext = "No additional context available.";
    }
    
    const fullContext = topic === "Deep Dive" 
      ? `CORE CONTEXT:\n${currentChunkText}\n\nRELATED GLOBAL CONTEXT:\n${globalContext}`
      : `Current Section: ${currentChunkText}\n\nDocument Overview:\n${globalContext}`;
    
    setChatHistory(prev => [...prev, { role: 'user', content: topic === "Deep Dive" ? "Perform a Deep Dive on this section" : `Explain: ${topic}` }]);
    setIsAudioLoading(true);
    setError(null);
    
    try {
      const { text, sources } = await explainTopic(topic, fullContext);
      setChatHistory(prev => [...prev, { role: 'assistant', content: text }]);
      
      // Read explanation aloud only in Conversation Mode
      if (!isMuted && isExplaining && isConversationMode) {
        speechService.speak(text, {
          rate: assistantSpeed,
          pitch: 1.0,
          volume: 1.0,
          onEnd: () => {
            if (isConversationMode) {
              toggleListening();
            }
          }
        });
      }
    } catch (err: any) {
      console.error("Explain Error:", err);
      const errorMessage = err?.message || String(err);
      
      if (errorMessage.toLowerCase().includes('429') || 
          errorMessage.toLowerCase().includes('quota') ||
          err?.status === 'RESOURCE_EXHAUSTED') {
        setIsQuotaExceeded(true);
        setError("AI Quota exceeded. Please wait a few seconds and try again.");
      } else {
        const detailedError = errorMessage.length > 150 ? errorMessage.slice(0, 150) + "..." : errorMessage;
        setError(`AI Error: ${detailedError}`);
      }
    } finally {
      setIsAudioLoading(false);
    }
  };

  const handleChat = async (e?: React.FormEvent, voiceMessage?: string) => {
    if (e) e.preventDefault();
    const message = voiceMessage || userInput;
    if (!message.trim()) return;
    registerInteraction();
    await new Promise(resolve => setTimeout(resolve, 500));

    if (!voiceMessage) setUserInput('');
    setChatHistory(prev => [...prev, { role: 'user', content: message }]);
    setIsAudioLoading(true);
    setIsListening(false);
    setError(null);
    
    const docId = currentDocId || currentFileName || "temp-doc";
    let globalContext = "";
    try {
      const searchResults = await searchDocument(docId, message);
      globalContext = searchResults.map(r => `[Page ${r.pageNumber}]: ${r.text}`).join('\n\n');
    } catch (e) {
      console.error("Global search failed", e);
    }

    const currentPageContext = chunks.slice(Math.max(0, currentChunkIndex - 5), currentChunkIndex + 1).map(c => c.text).join(' ');
    const fullContext = `CURRENT PAGE CONTEXT:\n${currentPageContext}\n\nGLOBAL DOCUMENT CONTEXT (Relevant Excerpts):\n${globalContext}`;

    try {
      const response = await chatWithDocument(message, chatHistory, fullContext);
      setChatHistory(prev => [...prev, { role: 'assistant', content: response }]);
      
      if (!isMuted && isConversationMode) {
        speechService.speak(response, {
          rate: assistantSpeed,
          pitch: 1.0,
          volume: 1.0,
          onEnd: () => {
            if (isConversationMode) {
              // Small delay before listening again to avoid hearing own echo
              setTimeout(() => {
                if (isConversationMode) {
                  try {
                    recognitionRef.current?.start();
                    setIsListening(true);
                  } catch (e) {
                    console.error("Failed to resume listening", e);
                  }
                }
              }, 500);
            }
          }
        });
      }
    } catch (err: any) {
      console.error("Chat Error:", err);
      const errorMessage = err?.message || String(err);
      
      if (errorMessage.toLowerCase().includes('429') || 
          errorMessage.toLowerCase().includes('quota') ||
          err?.status === 'RESOURCE_EXHAUSTED') {
        setError("AI Rate Limit Reached (Free Tier). Please wait a few seconds and try again.");
      } else if (errorMessage.includes("API key not valid") || errorMessage.includes("400")) {
        setError(`AI Configuration Error: Your Gemini API Key is invalid or missing. 
          1. Go to "Settings" (gear icon) -> "Secrets".
          2. Add "MY_API_KEY" (or "VITE_MY_API_KEY" for frontend access).
          3. Ensure the value is a valid key from Google AI Studio.
          4. RESTART the app after saving.`);
      } else {
        // Show more of the error message for debugging
        const detailedError = errorMessage.length > 150 ? errorMessage.slice(0, 150) + "..." : errorMessage;
        setError(`AI Tutor Error: ${detailedError}. Please check your API key in Settings.`);
      }
    } finally {
      setIsAudioLoading(false);
    }
  };

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [chatHistory]);

  useEffect(() => {
    if (contentScrollRef.current) {
      contentScrollRef.current.scrollTop = 0;
    }
  }, [currentChunkIndex]);

  const handleRetry = () => {
    setIsQuotaExceeded(false);
    setError(null);
    setIsPlaying(true);
  };

  const jumpToChunk = (index: number) => {
    if (index < 0 || index >= chunks.length) return;
    setCurrentChunkIndex(index);
    
    // Ensure the page containing this chunk is expanded in the sidebar
    const chunk = chunks[index];
    if (chunk) {
      setExpandedPages(prev => {
        const next = new Set(prev);
        next.add(chunk.pageNumber);
        return next;
      });
    }
  };

  const jumpToPage = async (pageNumber: number, forceOcr: boolean = false) => {
    registerInteraction();
    setExpandedPages(prev => {
      const next = new Set(prev);
      next.add(pageNumber);
      return next;
    });

    const firstChunkIndex = chunks.findIndex(c => c.pageNumber === pageNumber);
    
    // If we have chunks and not forcing OCR, just jump
    if (firstChunkIndex !== -1 && !forceOcr) {
      jumpToChunk(firstChunkIndex);
      setTargetPage(null);
    } else if (pdfDocRef.current && pageNumber <= numPages) {
      // Page not loaded yet or forcing OCR, trigger priority load
      setTargetPage(pageNumber);
      setIsPlaying(false);
      
      try {
        const imageData = await getPageImage(pdfDocRef.current, pageNumber);
        const { text: textLayer } = await getPageText(pdfDocRef.current, pageNumber);
        let text = "";
        let isOcr = false;
        
        const cleanedTextLayer = cleanExtractedText(textLayer);

        if (forceOcr || (cleanedTextLayer.length < 50 && imageData)) {
          try {
            setProcessingStatus(`Analyzing page ${pageNumber}...`);
            let visionText = await extractTextFromImage(imageData, false); 
            let cleanedVision = cleanExtractedText(visionText);
            
            if (cleanedVision.length < 50 || forceOcr) {
              setProcessingStatus(`Deep scanning page ${pageNumber}...`);
              visionText = await extractTextFromImage(imageData, true); 
              cleanedVision = cleanExtractedText(visionText);
            }
            
            if (cleanedVision.length > 0) {
              text = cleanedVision;
              isOcr = true;
            } else {
              text = cleanedTextLayer;
            }
          } catch (ocrErr) {
            text = cleanedTextLayer;
          }
        } else {
          text = cleanedTextLayer;
        }
        
        const newPage = { pageNumber, text, hasImage: isOcr };
        
        setPdfPages(prev => {
          const next = [...prev.filter(p => p.pageNumber !== pageNumber), newPage].sort((a, b) => a.pageNumber - b.pageNumber);
          const newChunks = splitPageIntoChunks(newPage);
          setPageChunks(prevChunks => ({
            ...prevChunks,
            [pageNumber]: newChunks.length > 0 ? newChunks : [{ text: "[No text could be extracted from this page]", pageNumber, hasImage: false }]
          }));
          return next;
        });

        setProcessedPages(prev => {
          const next = new Set(prev);
          next.add(pageNumber);
          return next;
        });

        setTargetPage(null); // Clear target page on success
      } catch (err) {
        console.error("Failed to jump to page:", err);
        setError("Failed to load page " + pageNumber);
        setTargetPage(null); // Clear target page on error
      }
    }
  };

  // Effect to handle jumping once target page is loaded into chunks
  useEffect(() => {
    if (targetPage !== null) {
      const index = chunks.findIndex(c => c.pageNumber === targetPage);
      if (index !== -1) {
        jumpToChunk(index);
        setTargetPage(null);
      }
    }
  }, [chunks, targetPage]);

  const togglePageExpansion = (pageNum: number) => {
    setExpandedPages(prev => {
      const next = new Set(prev);
      if (next.has(pageNum)) next.delete(pageNum);
      else next.add(pageNum);
      return next;
    });
  };

  const skipPage = (direction: 'next' | 'prev') => {
    const currentChunk = chunks[currentChunkIndex];
    if (!currentChunk) return;
    
    const currentPage = currentChunk.pageNumber;
    let targetPageNum = direction === 'next' ? currentPage + 1 : currentPage - 1;
    
    if (targetPageNum < 1 || targetPageNum > numPages) return;

    // Find the first chunk of the target page
    const targetIndex = chunks.findIndex(c => c.pageNumber === targetPageNum);
    if (targetIndex !== -1) {
      jumpToChunk(targetIndex);
    } else {
      // Page not in chunks yet, use jumpToPage to fetch it
      jumpToPage(targetPageNum);
    }
  };

  const filteredChunks = useMemo(() => {
    if (!searchQuery) return chunks;
    const query = searchQuery.toLowerCase();
    return chunks.filter(c => c.text.toLowerCase().includes(query));
  }, [chunks, searchQuery]);

  // Speech Recognition Setup
  useEffect(() => {
    if (typeof window !== 'undefined' && !recognitionRef.current) {
      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SpeechRecognition) return;
      
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = true;
      recognitionRef.current.lang = 'en-US';

      recognitionRef.current.onresult = (event: any) => {
        const transcript = Array.from(event.results)
          .map((result: any) => result[0].transcript)
          .join('')
          .toLowerCase();

        if (event.results[event.results.length - 1].isFinal) {
          // 1. Check for commands first
          if (transcript.includes('stop') || transcript.includes('pause') || transcript.includes('wait')) {
            handleStopAndAsk();
            recognitionRef.current?.stop();
            return;
          }

          if (transcript.includes('resume') || transcript.includes('continue') || transcript.includes('start')) {
            setIsExplaining(false);
            setIsConversationMode(false);
            setIsPlaying(true);
            recognitionRef.current?.stop();
            return;
          }
          
          if (transcript.includes('highlight') || transcript.includes('important') || transcript.includes('mark')) {
            handleHighlightCurrent();
            return;
          }

          // 2. If in conversation mode and not a question, treat as a question or answer
          if (isConversationMode) {
            // Stop listening while AI is processing/speaking
            recognitionRef.current?.stop();
            handleChat(undefined, transcript);
          } else {
            // Regular mode: just update the input field
            setUserInput(transcript);
          }
        } else {
          // Interim results: update input field for visual feedback if not in conversation mode
          if (!isConversationMode) {
            setUserInput(transcript);
          }
        }
      };

      recognitionRef.current.onerror = (event: any) => {
        console.error('Speech recognition error:', event.error);
        setIsListening(false);
      };

      recognitionRef.current.onend = () => {
        if (isPlaying || isConversationMode) {
          try {
            recognitionRef.current?.start();
          } catch (e) {
            console.error("Failed to restart recognition", e);
          }
        } else {
          setIsListening(false);
        }
      };
    }
  }, [isPlaying, isConversationMode, handleChat, handleStopAndAsk, handleHighlightCurrent]);

  // Start/Stop recognition based on app state
  useEffect(() => {
    if (isPlaying || isConversationMode) {
      if (!isListening) {
        try {
          recognitionRef.current?.start();
          setIsListening(true);
        } catch (e) {
          console.error("Recognition start failed", e);
        }
      }
    } else {
      recognitionRef.current?.stop();
      setIsListening(false);
    }
  }, [isPlaying, isConversationMode, isListening]);

  const nextChunk = () => {
    let nextIndex = currentChunkIndex + 1;
    if (nextIndex < chunks.length) {
      setCurrentChunkIndex(nextIndex);
    }
  };

  const prevChunk = () => {
    let prevIndex = currentChunkIndex - 1;
    if (prevIndex >= 0) {
      setCurrentChunkIndex(prevIndex);
    }
  };

  const resetApp = () => {
    setPdfPages([]);
    setPageChunks({});
    setCurrentChunkIndex(0);
    setCurrentPageImage(null);
    setCurrentDocId(null);
    setHighlights([]);
    setChatHistory([]);
    setIsPlaying(false);
    setIsExplaining(false);
    pdfDocRef.current = null;
    lastPageNumberRef.current = null;
    speechService.cancel();
  };

  const toggleAssistantPause = () => {
    if (speechService.isPaused) {
      speechService.resume();
      setIsAssistantPaused(false);
    } else {
      speechService.pause();
      setIsAssistantPaused(true);
    }
  };

  const stopAssistantSpeech = () => {
    speechService.cancel();
    setIsAssistantPaused(false);
  };

  return (
    <div className={cn(
      "h-screen flex flex-col font-sans selection:bg-emerald-500/30 transition-colors duration-300 overflow-hidden",
      theme === 'dark' ? "bg-slate-950 text-slate-50" : "bg-slate-50 text-slate-900"
    )}>
      <audio ref={audioRef} className="hidden" />

      <header className={cn(
        "border-b p-4 lg:px-8 flex items-center justify-between backdrop-blur-md sticky top-0 z-50 transition-colors duration-300",
        theme === 'dark' ? "bg-slate-950/80 border-white/5" : "bg-white/80 border-slate-200"
      )}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-emerald-500 rounded-xl flex items-center justify-center shadow-lg shadow-emerald-500/20 rotate-3">
            <BookOpen className="text-white w-6 h-6 -rotate-3" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-emerald-50">Workable</h1>
            <p className="text-[10px] uppercase tracking-widest text-emerald-400 font-bold opacity-80">AI Study Engine</p>
          </div>
        </div>
        
        <div className="flex items-center gap-3 lg:gap-6">
          {pdfPages.length > 0 && (
            <button 
              onClick={() => setShowAssistant(!showAssistant)}
              className={cn(
                "p-2 rounded-xl transition-all",
                showAssistant ? "bg-sky-500 text-white" : "hover:bg-white/5 text-slate-400"
              )}
              title="Assistant Panel"
            >
              <MessageSquare className="w-5 h-5" />
            </button>
          )}
          {user ? (
            <div className="flex items-center gap-4">
              <button 
                onClick={() => setShowLibrary(!showLibrary)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg hover:bg-white/5 transition-colors text-xs font-medium"
              >
                <Library className="w-4 h-4 text-sky-400" />
                <span className="hidden sm:inline">Library</span>
              </button>
              <a 
                href="https://github.com/your-username/workable" 
                target="_blank" 
                rel="noopener noreferrer"
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg hover:bg-white/5 transition-colors text-xs font-medium text-slate-400 hover:text-white"
              >
                <Github className="w-4 h-4" />
                <span className="hidden sm:inline">Source</span>
              </a>
              <div className="h-8 w-[1px] bg-white/10 hidden sm:block" />
              <div className="flex items-center gap-3">
                <img src={user.photoURL || ''} alt="" className="w-8 h-8 rounded-full border border-emerald-500/30" />
                <button onClick={signOut} className="p-2 hover:bg-white/5 rounded-full text-slate-400 hover:text-red-400 transition-colors">
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-end">
              <span className="text-[7px] text-emerald-400/50 font-black uppercase tracking-[0.2em] mb-1">
                Your Personal Space
              </span>
              <button 
                onClick={signIn}
                className="flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-600 rounded-xl text-xs font-bold transition-all shadow-lg shadow-emerald-500/20 group"
              >
                <LogIn className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" /> 
                <span>Sign In</span>
              </button>
            </div>
          )}
          
          <div className="h-8 w-[1px] bg-white/10" />
          
          <button 
            onClick={() => setIsMuted(!isMuted)}
            className="p-2 hover:bg-white/5 rounded-full transition-colors"
          >
            {isMuted ? <VolumeX className="w-5 h-5 opacity-50" /> : <Volume2 className="w-5 h-5 text-emerald-400" />}
          </button>

          {pdfPages.length > 0 && (
            <button 
              onClick={() => {
                setPdfPages([]);
                setProcessedPages(new Set());
                setPageChunks({});
                setCurrentChunkIndex(0);
                setNumPages(0);
                pdfDocRef.current = null;
                localStorage.clear();
                window.location.reload();
              }}
              className="p-2 hover:bg-red-500/10 rounded-xl text-slate-500 hover:text-red-400 transition-all"
              title="Reset Application"
            >
              <Trash2 className="w-5 h-5" />
            </button>
          )}
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* Navigation Sidebar */}
        <AnimatePresence>
          {showNavigation && pdfPages.length > 0 && (
            <motion.div
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 320, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              className={cn(
                "h-full backdrop-blur-xl border-r z-40 flex flex-col shadow-2xl overflow-hidden shrink-0 transition-colors duration-300",
                theme === 'dark' ? "bg-slate-950/95 border-white/10" : "bg-white border-slate-200"
              )}
            >
              <div className="w-80 flex flex-col h-full">
                <div className="p-4 border-b border-white/5 space-y-3">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                    <input 
                      type="text"
                      placeholder="Search document..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-xl py-2 pl-10 pr-4 text-sm focus:outline-none focus:border-emerald-500/50 transition-all"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Hash className="absolute left-3 top-1/2 -translate-y-1/2 w-3 h-3 text-slate-500" />
                      <input 
                        type="text"
                        placeholder="Go to page..."
                        value={currentPageInput}
                        onChange={(e) => setCurrentPageInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const p = parseInt(currentPageInput);
                            if (!isNaN(p) && p > 0 && p <= (numPages || pdfPages.length)) {
                              jumpToPage(p);
                              setCurrentPageInput('');
                            }
                          }
                        }}
                        className="w-full bg-white/5 border border-white/10 rounded-lg py-1.5 pl-8 pr-3 text-[10px] focus:outline-none focus:border-emerald-500/50 transition-all"
                      />
                    </div>
                    <div className="text-[10px] font-bold text-slate-600 uppercase">/ {numPages || pdfPages.length}</div>
                  </div>
                </div>
                
                <div className="flex-1 overflow-y-auto p-2 space-y-1 scrollbar-hide" ref={sidebarRef}>
                  {searchQuery ? (
                    <div className="space-y-3 p-2">
                      <div className="text-[10px] font-bold text-slate-500 uppercase tracking-widest px-2 mb-2">
                        Search Results ({filteredChunks.length})
                      </div>
                      {filteredChunks.length > 0 ? (
                        filteredChunks.map((chunk, idx) => {
                          const originalIndex = chunks.indexOf(chunk);
                          const isCurrentChunk = currentChunkIndex === originalIndex;
                          return (
                            <button
                              key={idx}
                              ref={isCurrentChunk ? activeItemRef : null}
                              onClick={() => jumpToChunk(originalIndex)}
                              className={cn(
                                "w-full text-left p-3 rounded-xl transition-all border group scroll-mt-4",
                                isCurrentChunk 
                                  ? "bg-emerald-500/10 border-emerald-500/30 shadow-lg shadow-emerald-500/5" 
                                  : "bg-white/5 border-transparent hover:border-white/10"
                              )}
                            >
                              <div className="flex justify-between items-center mb-2">
                                <span className="text-[9px] font-black text-emerald-400 uppercase tracking-tighter bg-emerald-500/10 px-1.5 py-0.5 rounded">
                                  Page {chunk.pageNumber}
                                </span>
                                {isCurrentChunk && <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
                              </div>
                              <p className={cn(
                                "text-[11px] line-clamp-3 leading-relaxed transition-colors",
                                isCurrentChunk ? "text-slate-200" : "text-slate-400 group-hover:text-slate-200"
                              )}>
                                {highlightText(chunk.text, searchQuery)}
                              </p>
                            </button>
                          );
                        })
                      ) : (
                        <div className="py-20 text-center">
                          <Search className="w-8 h-8 text-slate-700 mx-auto mb-3 opacity-20" />
                          <p className="text-slate-500 text-xs">No matches found</p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-4 p-2">
                      {/* Progress Bar */}
                      {pdfPages.length < numPages && (
                        <div className="px-2 mb-4">
                          <div className="flex justify-between text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1">
                            <span>Processing Document</span>
                            <span>{numPages > 0 ? Math.round((pdfPages.length / numPages) * 100) : 0}%</span>
                          </div>
                          <div className="h-1 w-full bg-white/5 rounded-full overflow-hidden">
                            <motion.div 
                              className="h-full bg-emerald-500"
                              initial={{ width: 0 }}
                              animate={{ width: `${numPages > 0 ? (pdfPages.length / numPages) * 100 : 0}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {Array.from({ length: numPages || pdfPages.length }, (_, i) => i + 1).map(pageNum => {
                        const pageChunks = chunks.filter(c => c.pageNumber === pageNum);
                        const isCurrentPage = chunks[currentChunkIndex]?.pageNumber === pageNum;
                        const isExpanded = expandedPages.has(pageNum);
                        const isLoaded = processedPages.has(pageNum);
                        
                        return (
                          <div key={pageNum} className="space-y-1 scroll-mt-4" ref={isCurrentPage ? activeItemRef : null}>
                            <div className={cn(
                              "rounded-2xl transition-all border mx-1",
                              isCurrentPage ? "bg-emerald-500/5 border-emerald-500/20 shadow-lg shadow-emerald-500/5" : "bg-transparent border-transparent"
                            )}>
                              <button
                                onClick={() => {
                                  if (isLoaded) {
                                    togglePageExpansion(pageNum);
                                    jumpToPage(pageNum);
                                  }
                                }}
                                className={cn(
                                  "w-full text-left px-4 py-3 rounded-xl transition-all flex flex-col gap-1",
                                  !isLoaded && "opacity-50 cursor-wait"
                                )}
                              >
                                <div className="flex justify-between items-center w-full">
                                  <div className="flex items-center gap-2">
                                    <span className={cn(
                                      "text-[10px] font-black uppercase tracking-tighter px-1.5 py-0.5 rounded",
                                      isCurrentPage ? "bg-emerald-500 text-white" : "bg-white/10 text-slate-400"
                                    )}>
                                      P{pageNum}
                                    </span>
                                    <span className={cn(
                                      "text-xs font-bold truncate max-w-[180px]",
                                      isCurrentPage ? "text-emerald-400" : "text-slate-300"
                                    )}>
                                      {isLoaded ? `Page ${pageNum}` : "Loading..."}
                                    </span>
                                  </div>
                                  {isLoaded ? (
                                    isExpanded ? <ChevronDown className="w-4 h-4 text-slate-500" /> : <ChevronRight className="w-4 h-4 text-slate-500" />
                                  ) : (
                                    <Loader2 className="w-3 h-3 animate-spin text-slate-600" />
                                  )}
                                </div>
                              </button>
                              
                              <AnimatePresence>
                                {isExpanded && isLoaded && (
                                  <motion.div 
                                    initial={{ height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={{ height: 0, opacity: 0 }}
                                    className="overflow-hidden"
                                  >
                                    <div className="px-4 pb-4 space-y-3">
                                      <div className="space-y-1">
                                        <div className="text-[9px] font-bold text-slate-600 uppercase tracking-widest mb-2 pl-2">Sections</div>
                                        {pageChunks.map((chunk, idx) => {
                                          const originalIndex = chunks.indexOf(chunk);
                                          const isCurrentChunk = currentChunkIndex === originalIndex;
                                          return (
                                            <button
                                              key={idx}
                                              onClick={() => jumpToChunk(originalIndex)}
                                              className={cn(
                                                "w-full text-left px-3 py-2 rounded-lg text-[10px] transition-all flex items-center gap-3 group",
                                                isCurrentChunk ? "text-emerald-300 bg-emerald-500/10" : "text-slate-500 hover:text-slate-300 hover:bg-white/5"
                                              )}
                                            >
                                              <div className={cn(
                                                "w-1 h-1 rounded-full shrink-0 transition-all",
                                                isCurrentChunk ? "bg-emerald-500 scale-125" : "bg-slate-700 group-hover:bg-slate-500"
                                              )} />
                                              <span className="line-clamp-1">{chunk.text}</span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <main className={cn(
          "flex-1 overflow-y-auto relative transition-colors duration-300 scrollbar-hide",
          theme === 'dark' ? "bg-slate-950" : "bg-slate-50"
        )}>
          {/* Background Glows for Landing Page */}
          {pdfPages.length === 0 && theme === 'dark' && (
            <div className="absolute inset-0 overflow-hidden pointer-events-none">
              <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-emerald-500/10 blur-[120px] rounded-full" />
              <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-emerald-500/5 blur-[120px] rounded-full" />
            </div>
          )}

          <div className={cn(
            "max-w-5xl mx-auto p-6 lg:p-12 min-h-full flex flex-col",
            pdfPages.length === 0 && "justify-center"
          )}>

        <AnimatePresence>
          {showLibrary && (
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className={cn(
                "fixed inset-0 z-[100] flex items-center justify-center p-6 backdrop-blur-sm transition-colors duration-300",
                theme === 'dark' ? "bg-slate-950/90" : "bg-slate-900/40"
              )}
            >
              <div className={cn(
                "glass w-full max-w-4xl max-h-[80vh] rounded-3xl overflow-hidden flex flex-col shadow-2xl border transition-colors duration-300",
                theme === 'dark' ? "bg-slate-900/50 border-white/10" : "bg-white border-slate-200"
              )}>
                <div className="p-6 border-b border-white/10 flex justify-between items-center bg-white/5">
                  <h2 className="text-xl font-bold flex items-center gap-3">
                    <Library className="text-emerald-400" /> Your Library
                  </h2>
                  <button onClick={() => setShowLibrary(false)} className="p-2 hover:bg-white/10 rounded-full">
                    <ArrowRight className="w-5 h-5" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 md:grid-cols-2 gap-4 scrollbar-hide">
                  {library.length === 0 ? (
                    <div className="col-span-full py-20 text-center opacity-30">
                      <FileText className="w-16 h-16 mx-auto mb-4" />
                      <p>Your library is empty. Upload a PDF to get started.</p>
                    </div>
                  ) : (
                    library.map((item) => (
                      <div key={item.id} className="glass-hover p-4 rounded-2xl border border-white/5 flex flex-col gap-3 group">
                        <div className="flex justify-between items-start">
                          <h3 className="font-bold text-emerald-50 line-clamp-1">{item.title}</h3>
                          <button 
                            onClick={() => deleteDoc(doc(db, 'library', item.id!))}
                            className="p-2 opacity-0 group-hover:opacity-100 hover:bg-red-500/20 hover:text-red-400 rounded-lg transition-all"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="flex items-center justify-between text-[10px] uppercase tracking-widest text-slate-400 font-bold">
                          <span>{item.highlights?.length || 0} Highlights</span>
                          <span>Progress: {Math.round((item.currentChunkIndex || 0) * 100 / 10)}%</span>
                        </div>
                        <button 
                          onClick={() => loadFromLibrary(item)}
                          className="w-full py-2 bg-emerald-500/10 hover:bg-emerald-500 text-emerald-400 hover:text-white rounded-xl text-xs font-bold transition-all border border-emerald-500/20"
                        >
                          Open Document
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {pdfPages.length === 0 ? (
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="max-w-2xl mx-auto w-full"
          >
            <div 
              {...getRootProps()} 
              className={cn(
                "border-2 border-dashed rounded-[2.5rem] p-16 text-center transition-all cursor-pointer group glass",
                isDragActive ? "border-emerald-500 bg-emerald-500/5" : "border-white/10 hover:border-emerald-500/50 hover:bg-emerald-500/5"
              )}
            >
              <input {...getInputProps()} />
              <div className="w-24 h-24 bg-emerald-500/10 rounded-3xl flex items-center justify-center mx-auto mb-8 group-hover:scale-110 group-hover:rotate-3 transition-all duration-500 neon-border">
                {isProcessing ? (
                  <Loader2 className="w-12 h-12 text-emerald-500 animate-spin" />
                ) : (
                  <Upload className="w-12 h-12 text-emerald-500" />
                )}
              </div>
              <h2 className="text-3xl font-bold mb-3 text-emerald-50">
                {isProcessing ? (processingStatus || "Processing Knowledge...") : "Drop your knowledge here"}
              </h2>
              <p className="text-slate-400 text-sm max-w-xs mx-auto leading-relaxed">
                Upload any PDF to transform it into an interactive learning experience.
              </p>
              {!user && !isProcessing && (
                <div className="mt-8 pt-8 border-t border-white/5">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500 font-bold">
                    Sign in to save documents to your library permanently
                  </p>
                </div>
              )}
            </div>
            
            {error && (
              <div className="mt-6 p-4 bg-red-500/10 border border-red-500/20 rounded-2xl text-red-400 text-center text-sm font-medium">
                {error}
              </div>
            )}
            
            <div className="mt-16 grid grid-cols-1 gap-8 opacity-40">
              <div className="text-center group hover:opacity-100 transition-opacity">
                <Volume2 className="w-8 h-8 mx-auto mb-3 text-emerald-400" />
                <p className="text-[10px] font-bold uppercase tracking-[0.2em]">AI Audio Tutor</p>
              </div>
            </div>
          </motion.div>
        ) : (
          <div className="grid lg:grid-cols-1 gap-12 items-start">
            {/* Reader Section */}
            <div className="space-y-8">
              <div className={cn(
                "rounded-[2.5rem] h-[750px] flex flex-col relative overflow-hidden border transition-all duration-500",
                theme === 'dark' ? "bg-slate-900/40 border-white/5 neon-border" : "bg-white border-slate-200 shadow-xl"
              )}>
                <div className="absolute top-0 left-0 w-full h-1.5 bg-white/5 z-20">
                  <motion.div 
                    className="h-full bg-emerald-500 shadow-[0_0_20px_rgba(16,185,129,0.6)]"
                    initial={{ width: 0 }}
                    animate={{ width: `${chunks.length > 0 ? Math.min(100, ((currentChunkIndex + 1) / chunks.length) * 100) : 0}%` }}
                  />
                </div>

                {/* Header & Controls */}
                <div className="p-4 sm:p-6 border-b border-white/5 bg-slate-950/40 backdrop-blur-md z-10">
                  <div className="flex items-center justify-between w-full gap-4 mb-4 sm:mb-6">
                    <div className="flex items-center gap-2 sm:gap-4 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <div className="flex items-center gap-2">
                          <span className="px-2 sm:px-3 py-1 bg-emerald-500/10 text-emerald-400 rounded-full text-[8px] sm:text-[10px] font-black uppercase tracking-widest border border-emerald-500/20 whitespace-nowrap">
                            Page {chunks[currentChunkIndex]?.pageNumber || 1}
                          </span>
                          <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 whitespace-nowrap">
                            {chunks.length > 0 ? Math.min(100, Math.round(((currentChunkIndex + 1) / chunks.length) * 100)) : 0}%
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 sm:gap-1 flex-shrink-0">
                      <button 
                        onClick={() => skipPage('prev')}
                        className="p-1.5 sm:p-2.5 hover:bg-white/5 rounded-xl transition-all text-slate-500 hover:text-emerald-400 group flex flex-col items-center gap-0.5"
                        title="Previous Page"
                      >
                        <ChevronsLeft className="w-4 h-4 sm:w-5 sm:h-5" />
                        <span className="hidden sm:inline text-[7px] font-bold uppercase tracking-tighter opacity-0 group-hover:opacity-100 transition-opacity">Page</span>
                      </button>
                      <div className="h-4 sm:h-5 w-px bg-white/5 mx-0.5 sm:mx-1" />
                      <button 
                        onClick={prevChunk}
                        className="p-1.5 sm:p-2.5 hover:bg-white/5 rounded-xl transition-all text-slate-300 hover:text-emerald-400 group flex flex-col items-center gap-0.5"
                        title="Previous Paragraph"
                      >
                        <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
                        <span className="hidden sm:inline text-[7px] font-bold uppercase tracking-tighter opacity-0 group-hover:opacity-100 transition-opacity">Para</span>
                      </button>
                      <button 
                        onClick={nextChunk}
                        className="p-1.5 sm:p-2.5 hover:bg-white/5 rounded-xl transition-all text-slate-300 hover:text-emerald-400 group flex flex-col items-center gap-0.5"
                        title="Next Paragraph"
                      >
                        <ArrowRight className="w-4 h-4 sm:w-5 sm:h-5" />
                        <span className="hidden sm:inline text-[7px] font-bold uppercase tracking-tighter opacity-0 group-hover:opacity-100 transition-opacity">Para</span>
                      </button>
                      <div className="h-4 sm:h-5 w-px bg-white/5 mx-0.5 sm:mx-1" />
                      <button 
                        onClick={() => skipPage('next')}
                        className="p-1.5 sm:p-2.5 hover:bg-white/5 rounded-xl transition-all text-slate-500 hover:text-emerald-400 group flex flex-col items-center gap-0.5"
                        title="Next Page"
                      >
                        <ChevronsRight className="w-4 h-4 sm:w-5 sm:h-5" />
                        <span className="hidden sm:inline text-[7px] font-bold uppercase tracking-tighter opacity-0 group-hover:opacity-100 transition-opacity">Page</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <button
                        onClick={() => setIsPlaying(!isPlaying)}
                        disabled={isAudioLoading}
                        className={cn(
                          "w-14 h-14 rounded-2xl flex items-center justify-center transition-all relative group",
                          isPlaying 
                            ? "bg-white/5 text-white hover:bg-white/10" 
                            : "bg-emerald-500 text-white hover:scale-105 shadow-2xl shadow-emerald-500/30",
                          isAudioLoading && "opacity-50 cursor-wait"
                        )}
                      >
                        {isAudioLoading ? (
                          <Loader2 className="w-7 h-7 animate-spin" />
                        ) : isPlaying ? (
                          <Pause className="w-7 h-7 fill-current" />
                        ) : (
                          <Play className="w-7 h-7 fill-current ml-1" />
                        )}
                      </button>

                      {!isExplaining && (
                        <button
                          onClick={handleStopAndAsk}
                          className="flex items-center gap-3 px-6 py-3.5 bg-white/5 hover:bg-white/10 rounded-2xl transition-all border border-white/5 group"
                        >
                          <StopCircle className="w-5 h-5 text-emerald-500 group-hover:scale-110 transition-transform" />
                          <span className="text-sm font-bold tracking-tight">Stop & Ask</span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button 
                        onClick={handleHighlightCurrent}
                        className={cn(
                          "p-3.5 rounded-2xl transition-all border",
                          highlights.includes(chunks[currentChunkIndex]?.text)
                            ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-400"
                            : "bg-white/5 border-white/5 text-slate-400 hover:text-emerald-400 hover:bg-white/10"
                        )}
                        title="Highlight this section"
                      >
                        <Highlighter className="w-5 h-5" />
                      </button>
                      {user && !currentDocId && (
                        <button 
                          onClick={saveToLibrary}
                          className="p-3.5 bg-white/5 border border-white/5 text-slate-400 hover:text-emerald-400 hover:bg-white/10 rounded-2xl transition-all"
                          title="Save to Library"
                        >
                          <Save className="w-5 h-5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Content Area */}
                <div 
                  ref={contentScrollRef}
                  className="flex-1 overflow-y-auto scrollbar-hide relative p-10 lg:p-16 bg-slate-950/20 transition-all duration-500"
                >
                  {targetPage && (
                    <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/80 backdrop-blur-sm">
                      <div className="w-16 h-16 border-4 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin mb-6" />
                      <p className="text-xl font-black uppercase tracking-widest text-emerald-500 animate-pulse">
                        Loading Page {targetPage}
                      </p>
                      <p className="text-[10px] text-slate-500 mt-2 uppercase tracking-widest font-bold">{processingStatus}</p>
                    </div>
                  )}
                  <AnimatePresence mode="wait">
                    <div className="max-w-4xl mx-auto">
                      <motion.div
                        key={currentChunkIndex}
                        ref={currentChunkRef}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -20 }}
                        className={cn(
                          "font-light leading-[1.6] text-slate-100/90 pb-20 transition-all duration-500 text-2xl lg:text-4xl",
                          highlights.includes(chunks[currentChunkIndex]?.text) && "bg-emerald-500/10 rounded-2xl p-6 -mx-6 neon-border"
                        )}
                      >
                        {/* Golden Sentence Highlight */}
                        {(!chunks[currentChunkIndex]?.text || chunks[currentChunkIndex]?.text.trim() === "") ? (
                          <div className="py-20 text-center">
                            <FileX className="w-12 h-12 mx-auto mb-4 opacity-30" />
                            <p className="text-xl italic text-slate-500 mb-6">This page appears to be blank or contains only watermarks.</p>
                            <button 
                              onClick={() => jumpToPage(chunks[currentChunkIndex]?.pageNumber || 1, true)}
                              className="px-6 py-3 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded-full text-sm font-bold hover:bg-emerald-500 hover:text-white transition-all flex items-center gap-2 mx-auto"
                            >
                              <RefreshCcw className="w-4 h-4" /> Retry Page Analysis
                            </button>
                          </div>
                        ) : (
                          <Markdown className="text-2xl lg:text-4xl">
                            {chunks[currentChunkIndex]?.text}
                          </Markdown>
                        )}
                        
                        <div className="mt-4 flex items-center gap-2 text-[10px] uppercase tracking-widest font-bold text-emerald-400/60">
                          <FileText className="w-3 h-3" />
                          Page {chunks[currentChunkIndex]?.pageNumber}
                        </div>
                      </motion.div>
                    </div>
                  </AnimatePresence>
                </div>
              </div>

              {/* Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => {
                      handleStopAndAsk();
                      setShowAssistant(true);
                    }}
                    disabled={isAudioLoading}
                    className="px-6 py-3 bg-emerald-500 text-white rounded-full text-sm font-bold shadow-lg shadow-emerald-500/20 hover:scale-105 transition-all flex items-center gap-2"
                  >
                    <MessageSquare className="w-4 h-4" /> Ask Tutor
                  </button>
                </div>
              </div>
              </div>
            </div>
          )}
          </div>
          
          {/* Footer Info inside main */}
          <footer className="mt-auto p-12 border-t border-white/5 text-center">
            <p className="text-[10px] uppercase tracking-[0.3em] opacity-20">
              Powered by Gemini 3.1 & Google Search Grounding
            </p>
          </footer>
        </main>

        {/* Assistant Panel */}
        <AnimatePresence>
          {showAssistant && pdfPages.length > 0 && (
            <motion.aside 
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 400, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              className={cn(
                "h-full border-l flex flex-col z-40 transition-colors duration-300 shrink-0",
                theme === 'dark' ? "bg-slate-950 border-white/10" : "bg-white border-slate-200"
              )}
            >
              <div className="w-[400px] flex flex-col h-full">
                <div className="p-6 border-b border-white/5 flex flex-col gap-4">
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-3">
                      <div className="w-2.5 h-2.5 bg-emerald-500 rounded-full animate-pulse shadow-[0_0_10px_rgba(16,185,129,0.5)]" />
                      <h3 className="text-sm font-black uppercase tracking-[0.2em] text-emerald-50">Assistant</h3>
                    </div>
                    <div className="flex items-center gap-3">
                      {isExplaining && (
                        <button 
                          onClick={resumeReading}
                          className="px-3 py-1.5 bg-emerald-500/10 text-emerald-400 rounded-lg text-[10px] font-black uppercase tracking-widest hover:bg-emerald-500/20 transition-all border border-emerald-500/20"
                        >
                          Resume
                        </button>
                      )}
                      <button 
                        onClick={() => setShowAssistant(false)}
                        className="p-1.5 hover:bg-white/5 rounded-lg text-slate-500"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  

                  {/* Assistant Audio Controls */}
                  {chatHistory.length > 0 && (
                    <div className={cn(
                      "flex items-center justify-between gap-4 px-3 py-2 rounded-xl border",
                      theme === 'dark' ? "bg-white/5 border-white/5" : "bg-slate-50 border-slate-200"
                    )}>
                      <div className="flex items-center gap-1">
                        <button 
                          onClick={toggleAssistantPause}
                          className="p-2 hover:bg-white/10 rounded-lg text-emerald-500 transition-colors"
                          title={isAssistantPaused ? "Resume" : "Pause"}
                        >
                          {isAssistantPaused ? <Play className="w-3.5 h-3.5 fill-current" /> : <Pause className="w-3.5 h-3.5 fill-current" />}
                        </button>
                        <button 
                          onClick={stopAssistantSpeech}
                          className="p-2 hover:bg-white/10 rounded-lg text-slate-400 hover:text-red-500 transition-colors"
                          title="Stop"
                        >
                          <StopCircle className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      
                      <div className="flex items-center gap-2">
                        <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Speed</span>
                        <div className={cn(
                          "flex rounded-lg p-0.5",
                          theme === 'dark' ? "bg-slate-950" : "bg-slate-200"
                        )}>
                          {[1.0, 1.25, 1.5, 2.0].map((speed) => (
                            <button
                              key={speed}
                              onClick={() => setAssistantSpeed(speed)}
                              className={cn(
                                "px-2 py-1 text-[9px] font-bold rounded-md transition-all",
                                assistantSpeed === speed ? "bg-emerald-500 text-white" : "text-slate-500 hover:text-slate-700"
                              )}
                            >
                              {speed}x
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex-1 overflow-hidden flex flex-col">
                  {/* Page Image Preview */}
                  {currentPageImage && chunks[currentChunkIndex]?.hasImage && (
                    <div className="px-6 pt-4">
                      <div className={cn(
                        "relative group rounded-2xl overflow-hidden border shadow-xl",
                        theme === 'dark' ? "border-white/10 bg-slate-900" : "border-slate-200 bg-white"
                      )}>
                        <img 
                          src={currentPageImage} 
                          alt="Current PDF Page" 
                          className="w-full max-h-40 object-cover opacity-80 group-hover:opacity-100 transition-opacity duration-500"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    </div>
                  )}

                  <div 
                    ref={scrollRef}
                    className="flex-1 overflow-y-auto p-6 space-y-6 scrollbar-hide"
                  >
                    {chatHistory.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center p-8">
                        <div className="w-20 h-20 bg-emerald-500/10 rounded-full flex items-center justify-center mb-6 animate-pulse">
                          <MessageSquare className="w-10 h-10 text-emerald-500" />
                        </div>
                        <h3 className="text-lg font-black text-slate-200 mb-2 uppercase tracking-tight">Ready to Learn?</h3>
                        <p className="text-xs font-medium text-slate-500 max-w-[240px] leading-relaxed mb-8">
                          Ask a question about the document, or start a hands-free voice conversation.
                        </p>
                        
                        <div className="grid grid-cols-1 gap-3 w-full max-w-[280px]">
                          <button 
                            onClick={toggleListening}
                            className="w-full py-4 bg-emerald-500 text-white rounded-2xl font-black uppercase tracking-widest text-[10px] shadow-xl shadow-emerald-500/20 hover:scale-105 transition-all flex items-center justify-center gap-3"
                          >
                            <Mic className="w-4 h-4" /> Start Voice Mode
                          </button>
                        </div>
                      </div>
                    ) : (
                      chatHistory.map((msg, i) => (
                        <motion.div
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          key={i}
                          className={cn(
                            "max-w-[90%] p-4 rounded-2xl text-sm leading-relaxed shadow-sm",
                            msg.role === 'user' 
                              ? "ml-auto bg-emerald-500 text-white rounded-br-none" 
                              : theme === 'dark' 
                                ? "mr-auto bg-white/5 text-slate-200 border border-white/5 rounded-bl-none"
                                : "mr-auto bg-slate-100 text-slate-800 border border-slate-200 rounded-bl-none"
                          )}
                        >
                          <div className="markdown-body">
                            <Markdown>{msg.content}</Markdown>
                          </div>
                        </motion.div>
                      ))
                    )}
                  </div>

                  <form onSubmit={handleChat} className={cn(
                    "p-4 border-t",
                    theme === 'dark' ? "border-white/5 bg-slate-950/40" : "border-slate-200 bg-slate-50"
                  )}>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={toggleListening}
                        className={cn(
                          "relative px-4 h-12 rounded-xl flex items-center justify-center gap-2 transition-all border group",
                          isListening 
                            ? "bg-red-500 text-white border-red-500 shadow-lg shadow-red-500/20" 
                            : theme === 'dark' 
                              ? "bg-white/5 text-slate-500 hover:text-emerald-400 border-white/10 hover:border-emerald-500/30"
                              : "bg-white text-slate-400 hover:text-emerald-500 border-slate-200 hover:border-emerald-500/30 shadow-sm"
                        )}
                      >
                        {isListening ? (
                          <>
                            <div className="absolute -top-1 -right-1 w-3 h-3 bg-red-500 rounded-full animate-ping" />
                            <MicOff className="w-4 h-4" />
                            <span className="text-[10px] font-black uppercase tracking-widest">Stop</span>
                          </>
                        ) : (
                          <>
                            <Mic className="w-4 h-4" />
                            <span className="text-[10px] font-black uppercase tracking-widest hidden group-hover:block">Voice</span>
                          </>
                        )}
                      </button>
                      <div className="relative flex-1">
                        <input
                          ref={inputRef}
                          type="text"
                          value={userInput}
                          onChange={(e) => setUserInput(e.target.value)}
                          placeholder={isListening ? "Listening..." : "Ask Workable..."}
                          className={cn(
                            "w-full border rounded-xl py-3.5 pl-5 pr-12 text-sm font-medium focus:outline-none transition-all",
                            theme === 'dark' 
                              ? "bg-white/5 border-white/10 text-slate-200 focus:border-emerald-500/50 focus:bg-white/10 placeholder:text-slate-600"
                              : "bg-white border-slate-200 text-slate-900 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/20 placeholder:text-slate-400 shadow-sm"
                          )}
                        />
                        <button
                          type="submit"
                          className="absolute right-1.5 top-1.5 w-9 h-9 bg-emerald-500 text-white rounded-lg flex items-center justify-center hover:scale-105 transition-transform shadow-lg shadow-emerald-500/20"
                        >
                          <ArrowRight className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  </form>
                </div>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>

      {/* Floating Error Banner */}
      <AnimatePresence>
        {error && (
          <motion.div 
            initial={{ opacity: 0, y: 50, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: 50, x: '-50%' }}
            className="fixed bottom-8 left-1/2 bg-red-500/90 backdrop-blur-md text-white px-6 py-4 rounded-2xl shadow-2xl flex items-center gap-6 z-[100] border border-white/10 min-w-[320px]"
          >
            <div className="flex-1">
              <p className="text-sm font-medium">{error}</p>
            </div>
            <div className="flex items-center gap-3">
              <button 
                onClick={() => setError(null)}
                className="p-2 hover:bg-white/10 rounded-full transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

