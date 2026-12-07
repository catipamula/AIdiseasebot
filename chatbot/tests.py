import base64
import io
import zipfile
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.test import Client, TestCase
from django.urls import reverse

from .ai_service import TEXT_MODEL, VISION_MODEL, extract_document_text, generate_medical_reply_sync


class AuthenticationFlowTests(TestCase):
    def test_landing_page_shows_overview_without_login_form(self):
        response = self.client.get(reverse('landing'))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'id="siteHeader"')
        self.assertContains(response, 'id="for-patients"')
        self.assertContains(response, 'id="for-doctors"')
        self.assertContains(response, reverse('login'))
        self.assertContains(response, reverse('register'))
        self.assertNotContains(response, 'name="password"')

    def test_chat_requires_login(self):
        response = self.client.get(reverse('chat'))
        self.assertEqual(response.status_code, 302)
        self.assertIn(reverse('login'), response.url)

    def test_register_creates_user_and_redirects_to_login(self):
        response = self.client.post(
            reverse('register'),
            {
                'username': 'newuser',
                'email': 'newuser@example.com',
                'password1': 'StrongPass123!',
                'password2': 'StrongPass123!',
            },
        )
        self.assertEqual(response.status_code, 302)
        self.assertTrue(get_user_model().objects.filter(username='newuser').exists())

    def test_login_with_valid_credentials_redirects_to_chat(self):
        get_user_model().objects.create_user(username='alice', password='StrongPass123!')
        response = self.client.post(
            reverse('login'),
            {'username': 'alice', 'password': 'StrongPass123!'},
        )
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse('chat'))
        self.assertIn('_auth_user_id', self.client.session)

    def test_password_reset_page_accepts_registered_email(self):
        get_user_model().objects.create_user(username='bob', email='bob@example.com', password='StrongPass123!')
        response = self.client.post(
            reverse('password_reset'),
            {'email': 'bob@example.com'},
        )
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response.url, reverse('password_reset_done'))

    def test_login_with_csrf_enforcement_and_trusted_origin(self):
        get_user_model().objects.create_user(username='carol', password='StrongPass123!')
        csrf_client = Client(enforce_csrf_checks=True)
        get_resp = csrf_client.get(reverse('login'))
        self.assertEqual(get_resp.status_code, 200)
        self.assertIn('csrftoken', get_resp.cookies)
        self.assertIn('no-store', get_resp.headers.get('Cache-Control', ''))

        csrftoken = get_resp.cookies['csrftoken'].value
        post_resp = csrf_client.post(
            reverse('login'),
            {
                'username': 'carol',
                'password': 'StrongPass123!',
                'csrfmiddlewaretoken': csrftoken,
            },
            HTTP_ORIGIN='http://127.0.0.1:8000',
            HTTP_HOST='127.0.0.1:8000',
        )
        self.assertEqual(post_resp.status_code, 302)
        self.assertEqual(post_resp.url, reverse('chat'))

    def test_csrf_failure_renders_friendly_recovery_page(self):
        csrf_client = Client(enforce_csrf_checks=True)
        resp = csrf_client.post(reverse('login'), {'username': 'bad', 'password': 'bad'})
        self.assertEqual(resp.status_code, 403)
        self.assertContains(resp, 'Security Token Expired', status_code=403)

    def test_chat_renders_lix_ui_and_mic_controls(self):
        user = get_user_model().objects.create_user(username='dave', password='StrongPass123!')
        self.client.force_login(user)
        resp = self.client.get(reverse('chat'))
        self.assertEqual(resp.status_code, 200)
        self.assertIn('no-store', resp.headers.get('Cache-Control', ''))
        self.assertContains(resp, 'How can I assist you today?')
        self.assertContains(resp, 'id="micInlineBtn"')
        self.assertContains(resp, 'id="voiceModeOverlay"')
        self.assertContains(resp, 'id="voiceMicBtn"')
        self.assertContains(resp, 'id="plusMenuBtn"')
        self.assertContains(resp, 'id="attachFilesBtn"')
        self.assertNotContains(resp, 'id="providerOpenBtn"')
        self.assertNotContains(resp, 'id="providerDialog"')
        self.assertNotContains(resp, 'id="geminiKeyInput"')
        self.assertNotContains(resp, 'id="menuGeminiKey"')
        self.assertContains(resp, 'id="imageFileInput"')
        self.assertContains(resp, 'id="docFileInput"')
        self.assertContains(resp, 'viewport-fit=cover')

    def test_chat_api_requires_login_and_validates_payload(self):
        unauth_resp = self.client.post(
            reverse('chat_api'),
            data='{"message":"headache"}',
            content_type='application/json',
        )
        self.assertEqual(unauth_resp.status_code, 302)

        user = get_user_model().objects.create_user(username='eve', password='StrongPass123!')
        self.client.force_login(user)
        empty_resp = self.client.post(
            reverse('chat_api'),
            data='{"message":"   "}',
            content_type='application/json',
        )
        self.assertEqual(empty_resp.status_code, 400)


class MultimediaAttachmentTests(TestCase):
    def test_extract_document_text_from_inline_text(self):
        extracted = extract_document_text({
            'type': 'document',
            'name': 'notes.txt',
            'text': 'Fever 101F for two days, mild cough.',
        })
        self.assertEqual(extracted, 'Fever 101F for two days, mild cough.')

    def test_extract_document_text_from_docx_base64(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as zf:
            zf.writestr(
                'word/document.xml',
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                '<w:body><w:p><w:r><w:t>Blood pressure 120/80</w:t></w:r></w:p></w:body>'
                '</w:document>',
            )
        encoded = base64.b64encode(buf.getvalue()).decode('ascii')
        extracted = extract_document_text({
            'type': 'document',
            'name': 'report.docx',
            'mimeType': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'base64': f'data:application/octet-stream;base64,{encoded}',
        })
        self.assertIn('Blood pressure 120/80', extracted)


class AIServiceModelTests(TestCase):
    def test_default_models_use_free_tier_small_open_models(self):
        self.assertEqual(TEXT_MODEL, 'meta-llama/Llama-3.2-3B-Instruct')
        self.assertEqual(VISION_MODEL, 'Qwen/Qwen3-VL-8B-Instruct')

    @patch('chatbot.ai_service._try_free_external_provider', return_value=None)
    @patch('chatbot.ai_service._get_hf_client')
    def test_falls_back_when_primary_model_not_supported(self, mock_get_client, _mock_ext):
        mock_client = MagicMock()
        mock_client.chat.completions.create.side_effect = [
            Exception("{'code': 'model_not_supported', 'message': 'not supported by any provider'}"),
            SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content='Description:\n- Fallback worked.'))]),
        ]
        mock_get_client.return_value = mock_client

        reply = generate_medical_reply_sync('mild fever')
        self.assertIn('Fallback worked.', reply)
        self.assertEqual(mock_client.chat.completions.create.call_count, 2)

    @patch('chatbot.ai_service._try_free_external_provider', return_value=None)
    @patch('chatbot.ai_service._get_hf_client')
    def test_402_payment_required_shows_actionable_notice(self, mock_get_client, _mock_ext):
        mock_client = MagicMock()
        mock_client.chat.completions.create.side_effect = Exception("402 Payment Required: Purchase pre-paid credits")
        mock_get_client.return_value = mock_client

        reply = generate_medical_reply_sync('headache')
        self.assertIn('402 Payment Required', reply)
        self.assertIn('OLLAMA_MODEL', reply)

    @patch.dict('os.environ', {'GROQ_API_KEY': 'test_groq_key'}, clear=False)
    @patch('chatbot.ai_service.requests.post')
    def test_uses_free_external_provider_when_configured(self, mock_post):
        mock_resp = MagicMock()
        mock_resp.json.return_value = {
            'choices': [{'message': {'content': 'Description:\n- Groq free reply.'}}]
        }
        mock_post.return_value = mock_resp

        reply = generate_medical_reply_sync('cough')
        self.assertIn('Groq free reply.', reply)
        self.assertIn('api.groq.com', mock_post.call_args[0][0])

    @patch('chatbot.ai_service._get_gemini_client')
    def test_uses_gemini_interactions_api_with_supplied_key_and_image(self, mock_gemini_client):
        mock_client = MagicMock()
        mock_client.interactions.create.return_value = SimpleNamespace(
            output_text='Description:\n- Mild skin irritation.'
        )
        mock_gemini_client.return_value = mock_client

        reply = generate_medical_reply_sync(
            'Check this rash',
            attachments=[{
                'type': 'image',
                'name': 'rash.jpg',
                'dataUrl': 'data:image/jpeg;base64,/9j/4AAQ',
            }],
            provider='gemini',
            gemini_api_key='AIza_test_key',
        )
        self.assertIn('Mild skin irritation.', reply)
        mock_gemini_client.assert_called_once_with('AIza_test_key')
        kwargs = mock_client.interactions.create.call_args.kwargs
        self.assertEqual(kwargs['model'], 'gemini-3.8-flash')
        self.assertEqual(kwargs['input'][1]['type'], 'image')
        self.assertEqual(kwargs['input'][1]['mime_type'], 'image/jpeg')

    @patch('chatbot.ai_service._get_gemini_client')
    def test_gemini_falls_back_on_503_service_unavailable(self, mock_gemini_client):
        mock_client = MagicMock()
        mock_client.interactions.create.side_effect = [
            Exception("503 service_unavailable: gemini-3.8-flash is currently experiencing high demand"),
            SimpleNamespace(output_text='Description:\n- Recovered via fallback model.'),
        ]
        mock_gemini_client.return_value = mock_client

        reply = generate_medical_reply_sync(
            'mild fever',
            provider='gemini',
            gemini_api_key='AIza_test_key',
        )
        self.assertIn('Recovered via fallback model.', reply)
        self.assertEqual(mock_client.interactions.create.call_count, 2)
        self.assertEqual(mock_client.interactions.create.call_args_list[1].kwargs['model'], 'gemini-3.5-flash-lite')

    @patch('chatbot.ai_service._get_gemini_client')
    def test_cleans_intro_outro_and_asterisk_marks_from_reply(self, mock_gemini_client):
        mock_client = MagicMock()
        mock_client.interactions.create.return_value = SimpleNamespace(
            output_text=(
                "Hello! I understand you are not feeling well.\n"
                "Here is some helpful information regarding your symptoms:\n"
                "**Description:**\n"
                "* Viral infection causing fever.\n"
                "Tablets:\n"
                "**Paracetamol:** Helps reduce fever.\n"
                "*Please note: Always consult a doctor.*\n"
                "Natural Home Remedies:\n"
                "- Gargle with warm salt water.\n"
                "I hope you feel better soon! Please let me know if you have any other questions."
            )
        )
        mock_gemini_client.return_value = mock_client

        reply = generate_medical_reply_sync(
            'fever and cold',
            provider='gemini',
            gemini_api_key='AIza_test_key',
        )
        self.assertTrue(reply.startswith('Description:'))
        self.assertNotIn('*', reply)
        self.assertNotIn('Hello!', reply)
        self.assertNotIn('hope you feel better', reply)
        self.assertIn('- Viral infection causing fever.', reply)
        self.assertIn('Paracetamol: Helps reduce fever.', reply)
        self.assertIn('Important Note:', reply)
        self.assertGreater(reply.index('Important Note:'), reply.index('Natural Home Remedies:'))
        self.assertIn('- Always consult a doctor.', reply)

    @patch('chatbot.views.generate_medical_reply_sync', return_value='Description:\n- Ok via Gemini')
    def test_chat_api_forwards_provider_and_gemini_key(self, mock_generate):
        user = get_user_model().objects.create_user(username='frank', password='StrongPass123!')
        self.client.force_login(user)
        resp = self.client.post(
            reverse('chat_api'),
            data='{"message":"fever","provider":"gemini","geminiApiKey":"AIza_user_key"}',
            content_type='application/json',
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()['message'], 'Description:\n- Ok via Gemini')
        mock_generate.assert_called_once_with(
            'fever', [], provider='gemini', gemini_api_key='AIza_user_key'
        )
