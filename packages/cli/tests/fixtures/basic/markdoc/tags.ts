import type { Schema } from '@markdoc/markdoc';
import { Callout, TYPES } from '../components/Callout';

export const callout: Schema = {
  render: Callout,
  children: ['paragraph'],
  attributes: {
    type: { type: String, default: 'note', matches: TYPES },
    title: { type: String },
  },
};
