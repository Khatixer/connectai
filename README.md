# ConnectAI 🔌🤖

ConnectAI is an AI-powered developer workspace designed to streamline API integration, documentation, and analysis. Built with a lightweight Node.js backend and a reactive Alpine.js frontend, it leverages the Google Gemini API to generate OpenAPI specifications, analyze API versions, and build multi-connector pipelines in real-time.

## ✨ Features

*   **⚡ Real-Time AI Generation:** Generate OpenAPI specifications and client code on the fly. Responses are streamed directly to the terminal UI using Server-Sent Events (SSE).
*   **🧩 API Connectors:** Save, manage, and utilize pre-built API templates (like Stripe or GitHub) for rapid integration.
*   **🛠️ Recipe Builder:** Wire multiple API connectors together into intelligent data pipelines. 
*   **🔍 API Diff Analyzer:** Compare two different versions of an OpenAPI specification. The AI automatically categorizes breaking changes (🔴), deprecations (🟡), and new additions (🟢).
*   **💻 Developer-First UI:** A retro-brutalist (Obsidian & Emerald) interface built for speed, featuring instant tab-routing and dark mode aesthetics.

## 🛠️ Tech Stack

*   **Frontend:** HTML5, Tailwind CSS, Alpine.js
*   **Backend:** Node.js, Express.js
*   **AI Integration:** Google Gemini (`@google/genai`)

## 🚀 Getting Started

Follow these instructions to get a copy of the project up and running on your local machine for development and testing.

### Prerequisites

*   [Node.js](https://nodejs.org/) installed on your machine.
*   A [Google Gemini API Key](https://aistudio.google.com/).

### Installation

1.  **Clone the repository:**
    ```bash
    git clone [https://github.com/Khatixer/connectai.git](https://github.com/Khatixer/connectai.git)
    cd connectai
    ```

2.  **Install dependencies:**
    ```bash
    npm install
    ```

3.  **Configure Environment Variables:**
    *   Rename the `.env.example` file to `.env` (or create a new `.env` file in the root directory).
    *   Add your Gemini API key:
        ```env
        GEMINI_API_KEY=your_actual_api_key_here
        ADMIN_USERNAME=admin
        ADMIN_PASSWORD=connectai
        SESSION_SECRET=your_session_secret
        ```

4.  **Start the server:**
    ```bash
    npm start
    ```

5.  **Open the app:**
    Navigate to `http://localhost:3000` in your web browser. Log in using the admin credentials specified in your `.env` file.

## 🤝 Contributing

Contributions, issues, and feature requests are welcome! 

## 📝 License

This project is open-source and available under the [MIT License](LICENSE).
