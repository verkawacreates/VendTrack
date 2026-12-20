// Contributor: Alexandra Nicole Duyan
// Contributor: Eliza Denise Noble
// Contributor: Nathan Zabala
// Contributor: Troy Gian Tumampoc

import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ShopView } from './components/ShopView.tsx';
import './index.css';

const isShop = window.location.pathname.replace(/\/+$/, '') === '/shop';

createRoot(document.getElementById('root')!).render(isShop ? <ShopView /> : <App />);
