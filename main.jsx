import './api.js';
import { createRoot } from 'react-dom/client';
import App from '../src/App.jsx';
import '../src/index.css';
import './mobile.css';
import Config from './config.jsx';
createRoot(document.getElementById('root')).render(<><App /><Config /></>);
