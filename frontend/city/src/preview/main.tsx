import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@grooveli/frontend-domain/tokens.css';
import './preview.css';
import { CharacterPreview } from './CharacterPreview';

// G06.3B dev-only entry (character-preview.html). Not imported by the city app.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CharacterPreview />
  </StrictMode>,
);
