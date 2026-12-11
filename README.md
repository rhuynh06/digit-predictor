# MNIST Digit Predictor

A React and TypeScript app for drawing handwritten digits and getting predictions from a Flask API backed by a trained TensorFlow CNN.

## Run locally

Use Python 3.10 for the backend (matching `backend/Dockerfile`; TensorFlow is not available for the Python 3.15 environment checked here). Start from the repository root:

```bash
cd backend
python3.10 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python app.py
```

In another terminal, start the frontend:

```bash
cd frontend
npm install
npm run dev
```

The frontend runs at `http://localhost:5173` and calls the backend at `http://localhost:5050`. For frontend commands, see [frontend/README.md](frontend/README.md).

## Project layout

- `frontend/`: React UI and Vite configuration
- `backend/`: Flask prediction API, MNIST training script, and saved model
- `docs/`: configured Vite build output for the GitHub Pages site

The backend expects the saved model at `backend/mnist_digit_cnn_model.keras`. The frontend build requires the drawing component and stylesheet in `frontend/src/`.
