import animate from 'tailwindcss-animate'

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Ramp lives in src/index.css so .dark keeps working
        canvas: 'var(--canvas)',
        surface: 'var(--surface)',
        raised: 'var(--raised)',
        'surface-hover': 'var(--raised)',
        border: 'var(--border)',
        primary: 'var(--primary)',
        secondary: 'var(--secondary)',
        muted: 'var(--muted)',
        accent: 'var(--accent)',
        'accent-text': 'var(--accent-text)',
        'accent-hover': '#06B6D4',
        success: 'var(--success)',
        track: 'var(--track)',
        warning: '#F59E0B',
        error: '#EF4444',
        // shadcn/ui semantic tokens — mapped onto the ramp above
        background: 'var(--canvas)',
        foreground: 'var(--primary)',
        card: 'var(--surface)',
        'card-foreground': 'var(--primary)',
        popover: 'var(--surface)',
        'popover-foreground': 'var(--primary)',
        'primary-foreground': 'var(--canvas)',
        'secondary-foreground': 'var(--canvas)',
        'muted-foreground': 'var(--muted)',
        'accent-foreground': 'var(--canvas)',
        destructive: 'var(--destructive)',
        'destructive-foreground': '#FFFFFF',
        input: 'var(--input)',
        ring: 'var(--accent)',
      },
      borderColor: {
        DEFAULT: 'var(--border)',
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
  plugins: [animate],
}