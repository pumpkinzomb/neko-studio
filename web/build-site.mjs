import {build} from 'esbuild';
// Reuse the editor's renderer and reduced-motion behavior, not a lookalike.
await build({
  stdin:{contents:`import {createRoot} from 'react-dom/client';
    import {DotField} from './src/DotField';
    const mount=document.getElementById('field');
    if(mount)createRoot(mount).render(<DotField className="chat-dot-field" mode="studio"/>);`,
    resolveDir:process.cwd(),loader:'tsx'},
  jsx:'automatic',bundle:true,minify:true,target:'es2022',outfile:'dist/site/motion.js',
  define:{'process.env.NODE_ENV':'"production"'}
});
