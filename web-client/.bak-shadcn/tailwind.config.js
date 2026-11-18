/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#0A0E17',
        surface: '#141B2D',
        'surface-hover': '#1A2342',
        border: '#1E2A4A',
        primary: '#E8ECF4',
        secondary: '#8B95B5',
        accent: '#22D3EE',
        'accent-hover': '#06B6D4',
        success: '#22C55E',
        warning: '#F59E0B',
        error: '#EF4444',
      },
      fontFamily: {
        // System stack keeps the app offline-first: no font request leaves the LAN.
        sans: ['Segoe UI', 'system-ui', 'Roboto', 'sans-serif'],
        mono: ['Consolas', 'ui-monospace', 'monospace'],
      },
      animation: {
        'pulse-slow': 'pulse 3s ease-in-out infinite',
      },
    },
  },
  plugins: [],
}