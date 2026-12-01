import { dark, Theme } from '../components/Theme';

export const theme = {
  render: Theme,
  attributes: { dark: { type: Boolean, default: dark } },
};
