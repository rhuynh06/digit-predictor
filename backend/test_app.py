import base64
from io import BytesIO
import unittest
from unittest.mock import Mock, patch

import numpy as np
from PIL import Image

model = Mock()
with patch("tensorflow.keras.models.load_model", return_value=model):
    import app as prediction_app


class PredictionApiTests(unittest.TestCase):
    def setUp(self):
        self.client = prediction_app.app.test_client()
        model.reset_mock()
        model.predict.side_effect = None
        model.predict.return_value = np.array([[0.1, 0.9]])

    @staticmethod
    def make_data_url():
        image = Image.new("L", (28, 28), color=255)
        image.putpixel((0, 0), 0)
        buffer = BytesIO()
        image.save(buffer, format="PNG")
        encoded_image = base64.b64encode(buffer.getvalue()).decode("ascii")
        return f"data:image/png;base64,{encoded_image}"

    def test_valid_image_returns_prediction_and_preprocesses_pixels(self):
        response = self.client.post(
            "/predict",
            json={"image": self.make_data_url()},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"prediction": [0.1, 0.9]})
        image_tensor = model.predict.call_args.args[0]
        self.assertEqual(image_tensor.shape, (1, 28, 28, 1))
        self.assertEqual(image_tensor[0, 0, 0, 0], 1.0)
        self.assertEqual(image_tensor[0, 0, 1, 0], 0.0)

    def test_missing_image_returns_bad_request(self):
        response = self.client.post("/predict", json={})

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json(), {"error": "No image provided"})
        model.predict.assert_not_called()

    def test_non_string_image_returns_bad_request(self):
        response = self.client.post("/predict", json={"image": 123})

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.get_json(),
            {"error": "Image must be a base64 data URL"},
        )
        model.predict.assert_not_called()

    def test_invalid_json_and_non_object_payload_return_bad_request(self):
        responses = (
            self.client.post(
                "/predict",
                data="{",
                content_type="application/json",
            ),
            self.client.post("/predict", json=["not", "an", "object"]),
        )

        for response in responses:
            with self.subTest(response=response.get_json()):
                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.get_json(),
                    {"error": "Request must be a JSON object"},
                )
        model.predict.assert_not_called()

    def test_malformed_image_data_returns_bad_request(self):
        invalid_images = (
            "not-a-data-url",
            "data:image/png;base64,%%%invalid-base64%%%",
            "data:image/png;base64,Zm9v",
        )

        for image_data in invalid_images:
            with self.subTest(image_data=image_data):
                response = self.client.post(
                    "/predict",
                    json={"image": image_data},
                )
                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.get_json(),
                    {"error": "Invalid image data"},
                )
        model.predict.assert_not_called()

    def test_prediction_failure_logs_detail_but_returns_generic_error(self):
        model.predict.side_effect = RuntimeError("internal detail")

        with self.assertLogs(prediction_app.app.logger, level="ERROR"):
            response = self.client.post(
                "/predict",
                json={"image": self.make_data_url()},
            )

        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.get_json(), {"error": "Prediction failed"})
        self.assertNotIn("internal detail", response.get_data(as_text=True))


if __name__ == "__main__":
    unittest.main()
