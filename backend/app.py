# for local deployment

from flask import Flask, request, jsonify
from flask_cors import CORS
import numpy as np
import tensorflow as tf
from PIL import Image
import io
import base64
import binascii
from pathlib import Path

app = Flask(__name__)

CORS(app, origins=["http://localhost:5173", "https://rhuynh06.github.io"], supports_credentials=True)

# set CORS manually
@app.after_request
def add_cors_headers(response):
    origin = request.headers.get('Origin')
    if origin in ['https://rhuynh06.github.io', 'http://localhost:5173']:
        response.headers.add('Access-Control-Allow-Origin', origin)
        response.headers.add('Access-Control-Allow-Credentials', 'true')
        response.headers.add('Access-Control-Allow-Headers', 'Content-Type')
        response.headers.add('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS')
    return response

# Load model once at startup
model = tf.keras.models.load_model(
    Path(__file__).resolve().with_name("mnist_digit_cnn_model.keras")
)


def preprocess_image(image_data: str) -> np.ndarray:
    header, separator, encoded_image = image_data.partition(",")
    if (
        not separator
        or not header.lower().startswith("data:")
        or not header.lower().endswith(";base64")
    ):
        raise ValueError("Invalid image data URL")

    try:
        image_bytes = base64.b64decode(encoded_image, validate=True)
    except (binascii.Error, ValueError) as error:
        raise ValueError("Invalid base64 image data") from error

    if not image_bytes:
        raise ValueError("Image data is empty")

    try:
        with Image.open(io.BytesIO(image_bytes)) as source_image:
            image = source_image.convert("L").resize((28, 28))
    except (OSError, ValueError) as error:
        raise ValueError("Image data is not a valid image") from error

    image_np = np.array(image)
    image_np = 1.0 - image_np / 255.0
    return image_np.reshape(1, 28, 28, 1)


@app.route("/predict", methods=["POST", "OPTIONS"])
def predict():
    if request.method == "OPTIONS":
        return '', 204  # Handle preflight

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Request must be a JSON object"}), 400

    image_data = data.get("image")
    if image_data is None or image_data == "":
        return jsonify({"error": "No image provided"}), 400
    if not isinstance(image_data, str):
        return jsonify({"error": "Image must be a base64 data URL"}), 400

    try:
        image_np = preprocess_image(image_data)
    except ValueError:
        return jsonify({"error": "Invalid image data"}), 400

    try:
        prediction = model.predict(image_np)
        prediction_scores = prediction[0].tolist()
    except Exception:
        app.logger.exception("Prediction failed")
        return jsonify({"error": "Prediction failed"}), 500

    return jsonify({"prediction": prediction_scores})

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5050)
