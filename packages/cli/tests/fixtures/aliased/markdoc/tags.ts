import { Note, TONES } from '@/components/Note';

export const note = {
  render: Note,
  attributes: { tone: { type: String, matches: TONES } },
};
