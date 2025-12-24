import { Component, signal, computed, inject, OnInit, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { GeminiService, ArchitectInputs } from './services/gemini.service';

interface ParsedPrompt {
  prompt: string;
  lockedVisuals: string;
  continuityNote: string;
}

export interface HistoryItem {
  id: string;
  timestamp: number;
  inputs: {
    character: string;
    background: string;
    mood: string;
    action?: string;
    cameraAngle?: string;
    promptTemplate?: string;
  };
  result: string;
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './app.component.html',
})
export class AppComponent implements OnInit {
  private geminiService = inject(GeminiService);

  // Predefined Lists
  readonly predefinedActions = [
    'None (Let AI Decide)',
    'Standing Still',
    'Walking Forward',
    'Walking Away',
    'Running',
    'Looking Around',
    'Talking / Dialogue',
    'Laughing',
    'Fighting / Combat',
    'Typing / Working',
    'Driving',
    'Eating / Drinking',
    'Sleeping',
    'Dancing'
  ];

  readonly predefinedAngles = [
    'None (Let AI Decide)',
    'Wide Shot',
    'Medium Shot',
    'Close-Up',
    'Extreme Close-Up',
    'Low Angle (Heroic)',
    'High Angle',
    'Overhead / Drone',
    'Dutch Angle',
    'Tracking Shot',
    'POV (Point of View)',
    'Over the Shoulder'
  ];

  // Default Template
  readonly defaultTemplate = '[Subject Description] + [Environment] + [New Action] + [Technical Specs]';

  // Inputs
  character = signal('');
  background = signal('');
  mood = signal('Cuek');
  action = signal(this.predefinedActions[0]);
  cameraAngle = signal(this.predefinedAngles[0]); // Default to 'None (Let AI Decide)'
  promptTemplate = signal(this.defaultTemplate);
  imagePreview = signal<string | null>(null);
  imageBase64 = signal<string | null>(null);

  // UI State
  showSettings = signal(false);
  showConsistencyModal = signal(false);
  consistencyWarning = signal('');

  // Validation State
  characterTouched = signal(false);
  backgroundTouched = signal(false);

  // State
  isLoading = signal(false);
  isCheckingContinuity = signal(false);
  isVideoGenerating = signal(false);
  promptResult = signal<string | null>(null);
  videoUrl = signal<string | null>(null);

  // History
  history = signal<HistoryItem[]>([]);

  // Validation
  characterInvalid = computed(() => this.characterTouched() && this.character().trim().length === 0); 
  backgroundInvalid = computed(() => this.backgroundTouched() && this.background().trim().length === 0);

  // Parsed result
  parsedPrompt = computed<ParsedPrompt>(() => {
    const raw = this.promptResult();
    if (!raw) return { prompt: '', lockedVisuals: '', continuityNote: '' };

    // New format parsing:
    // **[LOCKED VISUALS]**
    // ...
    // **[VEO 3 SEQUENCE PROMPT]**
    // ...
    // **[CONTINUITY NOTE]**
    // ...

    const lockedVisualsMatch = raw.match(/\[LOCKED VISUALS\]:?\s*\*?\*?([\s\S]*?)(?=\n.*\[VEO 3 SEQUENCE PROMPT\]|$)/i);
    const promptMatch = raw.match(/\[VEO 3 SEQUENCE PROMPT\]:?\s*\*?\*?([\s\S]*?)(?=\n.*\[CONTINUITY NOTE\]|$)/i);
    const continuityMatch = raw.match(/\[CONTINUITY NOTE\]:?\s*\*?\*?([\s\S]*?)$/i);

    return {
      lockedVisuals: lockedVisualsMatch ? lockedVisualsMatch[1].trim() : 'No locked visuals data.',
      prompt: promptMatch ? promptMatch[1].trim() : 'Could not parse prompt.',
      continuityNote: continuityMatch ? continuityMatch[1].trim() : 'No continuity note available.'
    };
  });

  constructor() {
    effect(() => {
      const draft = {
        character: this.character(),
        background: this.background(),
        mood: this.mood(),
        action: this.action(),
        cameraAngle: this.cameraAngle(),
        promptTemplate: this.promptTemplate(),
        imagePreview: this.imagePreview(),
        imageBase64: this.imageBase64()
      };
      try {
        localStorage.setItem('veo_current_draft', JSON.stringify(draft));
      } catch (e) {
        console.warn('Failed to save draft to localStorage', e);
      }
    });
  }

  ngOnInit() {
    // Load History
    const savedHistory = localStorage.getItem('veo_prompt_history');
    if (savedHistory) {
      try {
        this.history.set(JSON.parse(savedHistory));
      } catch (e) {
        console.error('Failed to parse history', e);
      }
    }

    // Load Draft
    const savedDraft = localStorage.getItem('veo_current_draft');
    if (savedDraft) {
      try {
        const draft = JSON.parse(savedDraft);
        this.character.set(draft.character || '');
        this.background.set(draft.background || '');
        this.mood.set(draft.mood || 'Cuek');
        this.action.set(draft.action || this.predefinedActions[0]);
        this.cameraAngle.set(draft.cameraAngle || this.predefinedAngles[0]);
        this.promptTemplate.set(draft.promptTemplate || this.defaultTemplate);
        if (draft.imagePreview) this.imagePreview.set(draft.imagePreview);
        if (draft.imageBase64) this.imageBase64.set(draft.imageBase64);
      } catch (e) {
        console.error('Failed to parse draft', e);
      }
    }
  }

  toggleSettings() {
    this.showSettings.update(v => !v);
  }

  updateCharacter(event: Event) {
    this.character.set((event.target as HTMLTextAreaElement).value);
  }

  updateBackground(event: Event) {
    this.background.set((event.target as HTMLTextAreaElement).value);
  }

  updateMood(event: Event) {
    this.mood.set((event.target as HTMLSelectElement).value);
  }

  updateAction(event: Event) {
    this.action.set((event.target as HTMLSelectElement).value);
  }

  updateCameraAngle(event: Event) {
    this.cameraAngle.set((event.target as HTMLSelectElement).value);
  }

  updatePromptTemplate(event: Event) {
    this.promptTemplate.set((event.target as HTMLTextAreaElement).value);
  }

  resetTemplate() {
    this.promptTemplate.set(this.defaultTemplate);
  }

  handleImageUpload(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        const result = e.target?.result as string;
        this.imagePreview.set(result);
        // Extract base64 part
        this.imageBase64.set(result.split(',')[1]);
      };
      reader.readAsDataURL(file);
    }
  }

  removeImage() {
    this.imagePreview.set(null);
    this.imageBase64.set(null);
  }

  clearAll() {
    this.character.set('');
    this.background.set('');
    this.mood.set('Cuek');
    this.action.set(this.predefinedActions[0]);
    this.cameraAngle.set(this.predefinedAngles[0]);
    this.promptTemplate.set(this.defaultTemplate);
    this.imagePreview.set(null);
    this.imageBase64.set(null);
    
    this.characterTouched.set(false);
    this.backgroundTouched.set(false);
    
    this.promptResult.set(null);
    this.videoUrl.set(null);
  }

  async generatePrompt() {
    // Mark as touched on submit attempt
    this.characterTouched.set(true);
    this.backgroundTouched.set(true);

    if (this.character().trim().length === 0 || this.background().trim().length === 0) return;

    // Check for previous locked visuals
    const currentLockedVisuals = this.parsedPrompt().lockedVisuals;
    const hasPreviousContext = currentLockedVisuals && 
                               currentLockedVisuals !== 'No locked visuals data.' && 
                               this.promptResult() !== null;

    if (hasPreviousContext) {
      this.isCheckingContinuity.set(true);
      try {
        const check = await this.geminiService.checkContinuity(this.getCurrentInputs(), currentLockedVisuals);
        this.isCheckingContinuity.set(false);
        
        if (!check.isConsistent) {
          this.consistencyWarning.set(check.warning || 'Significant deviation from previous scene detected.');
          this.showConsistencyModal.set(true);
          return; // Stop and wait for modal confirmation
        }
      } catch (e) {
        console.error("Continuity check failed", e);
        this.isCheckingContinuity.set(false);
        // Fallthrough to execute anyway if check fails
      }
    }

    // If no previous context or consistent, proceed
    this.executeGeneration();
  }

  confirmContinuityOverride() {
    this.showConsistencyModal.set(false);
    this.executeGeneration();
  }

  cancelGeneration() {
    this.showConsistencyModal.set(false);
    this.isLoading.set(false);
  }

  private getCurrentInputs(): ArchitectInputs {
    return {
      character: this.character(),
      background: this.background(),
      mood: this.mood(),
      action: this.action(),
      cameraAngle: this.cameraAngle(),
      image: this.imageBase64() || undefined,
      promptTemplate: this.promptTemplate()
    };
  }

  private async executeGeneration() {
    this.isLoading.set(true);
    this.promptResult.set(null);
    this.videoUrl.set(null); 

    try {
      const result = await this.geminiService.architectPrompt(this.getCurrentInputs());
      this.promptResult.set(result);
      this.addToHistory(result);
    } catch (error) {
      console.error(error);
      alert('Failed to generate prompt. Please check your inputs and try again.');
    } finally {
      this.isLoading.set(false);
    }
  }

  async createVideo() {
    const promptText = this.parsedPrompt().prompt;
    if (!promptText) return;

    this.isVideoGenerating.set(true);
    try {
      const url = await this.geminiService.generateVideo(promptText, this.imageBase64() || undefined);
      this.videoUrl.set(url);
    } catch (error) {
      console.error(error);
      alert('Video generation failed. Please try again later.');
    } finally {
      this.isVideoGenerating.set(false);
    }
  }

  copyPrompt() {
    const text = this.parsedPrompt().prompt;
    if (text) {
      navigator.clipboard.writeText(text);
    }
  }

  // History Methods
  addToHistory(result: string) {
    const newItem: HistoryItem = {
      id: Date.now().toString(36) + Math.random().toString(36).substr(2),
      timestamp: Date.now(),
      inputs: {
        character: this.character(),
        background: this.background(),
        mood: this.mood(),
        action: this.action(),
        cameraAngle: this.cameraAngle(),
        promptTemplate: this.promptTemplate()
      },
      result: result
    };
    
    // Keep last 12 items
    this.history.update(h => [newItem, ...h].slice(0, 12));
    this.saveHistoryToStorage();
  }

  saveHistoryToStorage() {
    localStorage.setItem('veo_prompt_history', JSON.stringify(this.history()));
  }

  deleteHistory(id: string, event: Event) {
    event.stopPropagation();
    this.history.update(h => h.filter(item => item.id !== id));
    this.saveHistoryToStorage();
  }

  restoreHistory(item: HistoryItem) {
    this.character.set(item.inputs.character);
    this.background.set(item.inputs.background);
    this.mood.set(item.inputs.mood);
    this.action.set(item.inputs.action || this.predefinedActions[0]);
    this.cameraAngle.set(item.inputs.cameraAngle || this.predefinedAngles[0]);
    this.promptTemplate.set(item.inputs.promptTemplate || this.defaultTemplate);
    this.promptResult.set(item.result);
    
    // Reset transient states
    this.imagePreview.set(null); 
    this.imageBase64.set(null);
    this.videoUrl.set(null); 
    
    // Reset validation state so errors don't show immediately upon restore
    this.characterTouched.set(false);
    this.backgroundTouched.set(false);

    // Scroll to top
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  formatDate(ts: number) {
    return new Date(ts).toLocaleDateString() + ' ' + new Date(ts).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
  }
}