// Contributor: Alexandra Nicole Duyan
// Contributor: Eliza Denise Noble
// Contributor: Nathan Zabala
// Contributor: Troy Gian Tumampoc
// Contributor: Johnver Ordeniza

import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ShopView } from './components/ShopView.tsx';
import { TechnicianView } from './components/TechnicianView.tsx';
import './index.css';

const path = window.location.pathname.replace(/\/+$/, '');

createRoot(document.getElementById('root')!).render(
  path === '/shop' ? <ShopView /> : path === '/technician' ? <TechnicianView /> : <App />
);
