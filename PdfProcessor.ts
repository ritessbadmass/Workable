import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';

// Set worker path using Vite's asset loading
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

export interface PdfPage {
  pageNumber: number;
  text: string;
  imageData?: string; // Base64 image data for OCR if needed
  hasImage: boolean;
}

export async function getPageImage(pdf: any, pageNumber: number): Promise<string | undefined> {
  try {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 2.0 }); // Faster rendering, still enough for OCR
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (context) {
      canvas.height = viewport.height;
      canvas.width = viewport.width;
      
      // Ensure white background for better OCR
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      
      // Apply contrast and brightness enhancement to help OCR "see" through watermarks
      // This makes the black text pop more against the gray watermark
      context.filter = 'contrast(1.4) brightness(1.05)';
      
      await page.render({ canvasContext: context as any, viewport }).promise;
      // Use high-quality JPEG to stay within Gemini's payload limits while maintaining OCR detail
      return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
    }
  } catch (e) {
    console.error(`Failed to render page ${pageNumber}:`, e);
  }
  return undefined;
}

export async function getPageDisplayImage(pdf: any, pageNumber: number): Promise<string | undefined> {
  try {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1.2 }); 
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (context) {
      canvas.height = viewport.height;
      canvas.width = viewport.width;
      await page.render({ canvasContext: context as any, viewport }).promise;
      return canvas.toDataURL('image/jpeg', 0.7); 
    }
  } catch (e) {
    console.error(`Failed to render display page ${pageNumber}:`, e);
  }
  return undefined;
}

export async function processPdf(file: File): Promise<{ pdf: any, numPages: number }> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;
  return { pdf, numPages: pdf.numPages };
}

export async function getPageText(pdf: any, pageNumber: number): Promise<{ text: string; hasImage: boolean }> {
  try {
    const page = await pdf.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const items = textContent.items as any[];
    
    // Filter out watermark items from the text layer
    const filteredItems = items.filter(item => {
      const str = item.str.toLowerCase();
      const isWatermark = 
        str.includes("jeemain.guru") || 
        str.includes("downloaded from") ||
        str.includes("jee main") ||
        str.includes("jeemain") ||
        str.includes("guru") ||
        str.includes("physics wallah") ||
        str.includes("unacademy");
      
      return !isWatermark;
    });

    console.log(`DEBUG: Page ${pageNumber} text layer items: ${filteredItems.length} (filtered from ${items.length})`);
    
    if (filteredItems.length === 0) {
      return { text: "", hasImage: true }; 
    }

    // Sort items by X to find potential columns
    const xCoords = filteredItems.map(i => i.transform[4]).sort((a, b) => a - b);
    const minX = xCoords[0];
    const maxX = xCoords[xCoords.length - 1];
    const midX = (minX + maxX) / 2;

    // Check if there's a significant gap in the middle to suggest columns
    const leftItems = filteredItems.filter(i => i.transform[4] < midX - 20);
    const rightItems = filteredItems.filter(i => i.transform[4] > midX + 20);
    
    let fullText = "";

    if (leftItems.length > filteredItems.length * 0.3 && rightItems.length > filteredItems.length * 0.3) {
      console.log(`Page ${pageNumber}: Detected two-column layout`);
      
      const processColumn = (columnItems: any[]) => {
        const lines: { y: number; items: any[] }[] = [];
        columnItems.forEach(item => {
          const y = item.transform[5];
          let line = lines.find(l => Math.abs(l.y - y) < 5);
          if (!line) {
            line = { y, items: [] };
            lines.push(line);
          }
          line.items.push(item);
        });
        lines.sort((a, b) => b.y - a.y);
        return lines.map(line => {
          line.items.sort((a, b) => a.transform[4] - b.transform[4]);
          return line.items.map(i => i.str).join(' ');
        }).join('\n');
      };

      fullText = processColumn(leftItems) + "\n\n" + processColumn(rightItems);
    } else {
      // Standard single column or complex layout
      const lines: { y: number; items: any[] }[] = [];
      filteredItems.forEach(item => {
        const y = item.transform[5];
        let line = lines.find(l => Math.abs(l.y - y) < 5);
        if (!line) {
          line = { y, items: [] };
          lines.push(line);
        }
        line.items.push(item);
      });
      lines.sort((a, b) => b.y - a.y);
      fullText = lines.map(line => {
        line.items.sort((a, b) => a.transform[4] - b.transform[4]);
        return line.items.map(i => i.str).join(' ');
      }).join('\n');
    }

    const text = fullText.trim();
    
    // Check for images/ops that indicate graphical content
    const operatorList = await page.getOperatorList();
    const hasImage = operatorList.fnArray.some(
      (fn: number) => 
        fn === (pdfjsLib as any).OPS.paintImageXObject || 
        fn === (pdfjsLib as any).OPS.paintInlineImageXObject ||
        fn === (pdfjsLib as any).OPS.paintImageMaskXObject
    );

    // Fallback: if filtering was too aggressive and removed everything, but we have raw items,
    // return a less filtered version or the raw text to ensure content is visible.
    if (!text && items.length > 0) {
      return { 
        text: items.map(i => i.str).join(' ').trim(), 
        hasImage 
      };
    }

    return { text, hasImage };
  } catch (e) {
    console.error(`Failed to get text for page ${pageNumber}:`, e);
    return { text: "", hasImage: false };
  }
}
