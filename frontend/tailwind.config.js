/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        surface: {
          primary: '#080F1E',
          secondary: '#0F192B',
          card: '#152238',
          elevated: '#1B2B45',
        },
        accent: {
          primary: '#20D995',
          secondary: '#38BDF8',
        },
        ink: {
          primary: '#F8FAFC',
          secondary: '#94A3B8',
          muted: '#64748B',
        },
        borderc: {
          DEFAULT: '#26364D',
          subtle: '#1D2B40',
        },
        cricket: {
          wicket: '#EF4444',
          four: '#22C55E',
          six: '#A78BFA',
          extra: '#FBBF24',
        },
        // Keep legacy utility tokens mapped to the Phase 9 palette for smooth compatibility.
        navy: {
          950: '#080F1E',
          900: '#0F192B',
          800: '#152238',
          700: '#1B2B45',
          600: '#26364D',
        },
      },
      fontFamily: {
        sans: [
          'Inter',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'Roboto',
          'sans-serif',
        ],
      },
    },
  },
  plugins: [],
};
