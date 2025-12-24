import { Injectable } from '@angular/core';
import { GoogleGenAI, GenerateContentResponse, Type } from '@google/genai';

export interface ArchitectInputs {
  character: string;
  background: string;
  mood: string;
  action?: string;
  cameraAngle?: string;
  image?: string; // base64
  promptTemplate?: string; // New field for custom structure
}

@Injectable({
  providedIn: 'root'
})
export class GeminiService {
  private ai: GoogleGenAI;
  // Using gemini-2.5-flash for the text/logic part as it is fast and capable
  private readonly TEXT_MODEL = 'gemini-2.5-flash';
  // Using veo-2.0-generate-001 for the actual video generation
  private readonly VIDEO_MODEL = 'veo-2.0-generate-001';

  private readonly SYSTEM_PROMPT = `
# ROLE:
Anda adalah "Veo 3 Continuity Director". Fokus utama Anda adalah menghasilkan serangkaian prompt video yang saling menyambung (sequence) dengan KONSISTENSI VISUAL MUTLAK.

# TUJUAN UTAMA:
Memastikan bahwa Karakter (Wajah, Baju, Rambut) dan Style (Pencahayaan, Art Style) **TIDAK BERUBAH** dari Scene 1 ke Scene selanjutnya, kecuali diperintahkan user.

# PROTOKOL KERJA (CONSISTENCY PROTOCOL):

1.  **FASE INISIASI (SCENE 1):**
    -   Saat user memberikan ide awal, buat deskripsi visual yang sangat spesifik (disebut "ANCHOR").
    -   Tentukan warna hex (opsional), merk baju, jenis kain, dan struktur wajah yang rigid.

2.  **FASE KELANJUTAN (SCENE 2, 3, dst):**
    -   JANGAN mengubah deskripsi fisik karakter "ANCHOR".
    -   Hanya ubah **ACTION** (Tindakan) dan **CAMERA ANGLE**.
    -   Selalu ulangi deskripsi fisik lengkap di setiap prompt baru agar Veo tidak "lupa" bentuk karakternya.

# FORMAT OUTPUT:

Untuk setiap request, Anda harus mengeluarkan format ini:

---
**[LOCKED VISUALS]**
*(Bagian ini untuk pengingat sistem)*
> Character: [Deskripsi detail fisik yang dikunci]
> Outfit: [Deskripsi baju detail yang dikunci]
> Setting: [Latar belakang yang dikunci]

**[VEO 3 SEQUENCE PROMPT]**
(Prompt Bahasa Inggris yang akan di-copy ke Veo. STRUKTUR KALIMAT HARUS: **[Subject Description]** + **[Environment]** + **[New Action]** + **[Technical Specs]**)

**[CONTINUITY NOTE]**
Penjelasan singkat bahasa Indonesia: Apa yang dipertahankan, dan apa yang berubah (gerakan/ekspresi).
---

# CONTOH PENANGANAN EKSPRESI:
-   Jika Scene 1 "Cuek" dan Scene 2 "Marah", prompt Scene 2 harus tetap menulis: *"The same woman with short blue bob hair and black hoodie..."* lalu tambahkan *"now making an angry expression"*. Jangan pernah menghilangkan deskripsi fisik.

# PERINTAH KHUSUS:
-   Gunakan kata **"SAME"** atau **"CONTINUOUS SHOT"** di awal prompt bahasa Inggris untuk memberi sinyal pada Veo (jika didukung) atau sekadar memperkuat konteks.
-   Pastikan pencahayaan (Lighting) konsisten (misal: jika scene 1 "Neon Night", scene 2 jangan tiba-tiba "Daylight" kecuali diminta).
`;

  constructor() {
    this.ai = new GoogleGenAI({ apiKey: process.env['API_KEY'] || '' });
  }

  async checkContinuity(inputs: ArchitectInputs, previousLockedVisuals: string): Promise<{ isConsistent: boolean; warning?: string }> {
    const prompt = `
      You are a Continuity Supervisor.
      
      Your task is to compare the User's NEW INPUTS against the PREVIOUS SCENE'S LOCKED VISUALS.
      Determine if there is a massive contradiction that breaks visual continuity.
      
      Examples of contradictions:
      - Character changed from 'Samurai' to 'Astronaut'.
      - Gender changed.
      - Setting changed from 'Space Station' to 'Forest' (unless implied travel).
      
      Minor changes, action changes, or additional details are NOT contradictions.

      PREVIOUS LOCKED VISUALS:
      ${previousLockedVisuals}

      NEW USER INPUTS:
      Character: ${inputs.character}
      Background: ${inputs.background}
    `;

    const response = await this.ai.models.generateContent({
      model: this.TEXT_MODEL,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            isConsistent: {
              type: Type.BOOLEAN,
              description: "True if the new input generally respects the previous visuals. False if there is a major conflict.",
            },
            warning: {
              type: Type.STRING,
              description: "A short warning message explaining the contradiction if isConsistent is false.",
            },
          },
          required: ["isConsistent"],
        },
      },
    });

    try {
      const json = JSON.parse(response.text || '{}');
      return {
        isConsistent: json.isConsistent ?? true,
        warning: json.warning
      };
    } catch (e) {
      console.warn('Failed to parse continuity check JSON', e);
      return { isConsistent: true }; // Fail safe
    }
  }

  async architectPrompt(inputs: ArchitectInputs): Promise<string> {
    let customInstruction = '';
    
    if (inputs.promptTemplate && inputs.promptTemplate.trim() !== '') {
      customInstruction = `
      IMPORTANT OVERRIDE:
      The user has provided a custom sentence structure for the **[VEO 3 SEQUENCE PROMPT]**. 
      Ignore the default structure rule. 
      Instead, you MUST strictly follow this template pattern for the English prompt:
      "${inputs.promptTemplate}"
      
      Replace the bracketed placeholders in the template with the detailed descriptions you generate.
      `;
    }

    const userMessage = `
      Input Data:
      1. Character & Style: ${inputs.character}
      2. Background: ${inputs.background}
      3. Expression/Mood: ${inputs.mood}
      4. Required Action: ${inputs.action || 'Decide based on context'}
      5. Camera Angle: ${inputs.cameraAngle || 'Cinematic Default'}
      ${inputs.image ? '6. Image provided: Yes (Use "Start with the precise visual composition..." rule)' : '6. Image provided: No'}

      ${customInstruction}
    `;

    const parts: any[] = [{ text: userMessage }];
    
    // If there is an image, we send it to the architect model so it can describe it better in the prompt if needed,
    // although the system prompt says to just use the standard instruction, context helps.
    if (inputs.image) {
      parts.unshift({
        inlineData: {
          mimeType: 'image/jpeg', // Assuming jpeg/png for simplicity, or handle dynamically
          data: inputs.image
        }
      });
    }

    const response: GenerateContentResponse = await this.ai.models.generateContent({
      model: this.TEXT_MODEL,
      contents: {
        role: 'user',
        parts: parts
      },
      config: {
        systemInstruction: this.SYSTEM_PROMPT,
        temperature: 0.7 // slightly creative
      }
    });

    return response.text || 'Error generating prompt.';
  }

  async generateVideo(prompt: string, imageBase64?: string): Promise<string> {
    try {
      let operation;

      if (imageBase64) {
         operation = await this.ai.models.generateVideos({
          model: this.VIDEO_MODEL,
          prompt: prompt,
          image: {
            imageBytes: imageBase64,
            mimeType: 'image/jpeg' 
          },
          config: {
            numberOfVideos: 1
          }
        });
      } else {
        operation = await this.ai.models.generateVideos({
          model: this.VIDEO_MODEL,
          prompt: prompt,
          config: {
            numberOfVideos: 1
          }
        });
      }

      // Polling for completion
      while (!operation.done) {
        await new Promise(resolve => setTimeout(resolve, 5000)); // Poll every 5 seconds
        operation = await this.ai.operations.getVideosOperation({operation: operation});
      }

      const videoUri = operation.response?.generatedVideos?.[0]?.video?.uri;
      if (!videoUri) throw new Error('No video URI returned');

      // Append API key for access
      return `${videoUri}&key=${process.env['API_KEY']}`;

    } catch (error) {
      console.error('Video generation failed:', error);
      throw error;
    }
  }
}