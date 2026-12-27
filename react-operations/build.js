import { copyFile, mkdir } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
for (const file of ['index.html', 'style.css', 'app.js', 'review.js']) {
  await copyFile(file, 'dist/' + file);
}
for (const pkg of ['react', 'react-dom']) {
  await copyFile('node_modules/' + pkg + '/umd/' + pkg + '.production.min.js', 'dist/' + pkg + '.js');
  await copyFile('node_modules/' + pkg + '/LICENSE', 'dist/' + pkg + '-LICENSE.txt');
}
