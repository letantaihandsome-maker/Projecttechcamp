/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef6ff',
          100: '#d9ebff',
          500: '#1665c0',
          600: '#0f4c92',
          700: '#0b386b',
        },
        outdoor: {
          500: '#15803d',
          600: '#166534',
        },
      },
    },
  },
  plugins: [],
};
