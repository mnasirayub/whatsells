# Security

Please do not open a public issue for a security problem. Use **Security > Report a vulnerability** on the
project's GitHub page. Include the steps to reproduce it, and leave out real API keys.

## What the app protects

- **API keys** are held in the browser and, during a run, in server memory. They are not written to disk or logs.
- **Keys go only to the chosen service.** Redirects are refused, and a custom address must use HTTPS unless it is
  on this computer or its network.
- **The server** listens on 127.0.0.1 and refuses other host names and cross-site requests.
- **The page** runs only its own code, and other sites cannot show it in a frame.
- **Page addresses come from an AI that reads the open web**, so the server refuses private and local
  addresses, including after redirects.

Running the server on a public address is not supported.
