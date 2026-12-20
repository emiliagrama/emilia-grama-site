import { createBrowserRouter } from "react-router-dom";
import SiteLayout from "./layouts/SiteLayout";
import Home from "./pages/Home";
import { lazy, Suspense } from "react";

const Lab = lazy(() => import("./pages/Lab"));
const Contact = lazy(() => import("./pages/Contact"));

export const router = createBrowserRouter([
  {
    path: "/",
    element: <SiteLayout />,
    children: [
      { index: true, element: <Home /> },
      {
        path: "/lab",
        element: (
          <Suspense fallback={<p>Loading...</p>}>
            <Lab />
          </Suspense>
        ),
      },
      {
        path: "contact",
        element: (
          <Suspense fallback={<p>Loading...</p>}>
            <Contact />
          </Suspense>
        ),
      },
    ],
  },
]);
