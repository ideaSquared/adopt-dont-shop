import { Route, Routes } from 'react-router';
import { HomePage } from '@/pages/HomePage';
import { Footer } from '@adopt-dont-shop/lib.components';

function App() {
  return (
    <div className="app">
      <main>
        <Routes>
          <Route path="/" element={<HomePage />} />
        </Routes>
      </main>
      <Footer />
    </div>
  );
}

export default App;
