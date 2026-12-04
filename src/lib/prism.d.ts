// Prism's core without the bundled plugins (prismjs/prism.js adds file-highlight); the grammars are side-effect imports.
declare module 'prismjs/components/prism-core.js' {
  const Prism: typeof import('prismjs');
  export default Prism;
}
