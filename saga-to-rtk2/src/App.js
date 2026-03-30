// src/App.js
import React, { Suspense, lazy } from "react";
import {
  BrowserRouter as Router,
  Route,
  Routes,
  Navigate,
  RouterProvider,
  createBrowserRouter,
} from "react-router-dom";
import { Provider } from "react-redux";
import store from "./redux/store";
import Users from "./components/Users";
import { RootLayout } from "./components/RootLayout";

const AddUser = lazy(() => import("./components/AddUser"));
const EditUser = lazy(() => import("./components/EditUser"));

const router = createBrowserRouter(
  [
    {
      path: "/",
      element: <RootLayout />,
      children: [
        { index: true, element: <Users /> }, // This renders at "/"
        { path: "add-user", element: <AddUser /> },
        { path: "edit-user/:id", element: <EditUser /> },
        { path: "*", element: <Navigate to="/" /> },
      ],
    },
  ],
  {
    basename: "/hello", // <-- The basename is placed here
  },
);

const App = () => (
  // <Provider store={store}>
  //   <Router basename='/taxi'>
  //     <Suspense fallback={<div>Loading...</div>}>
  //       <Routes>
  //         <Route exact path="/" element={<Users/>} />
  //         <Route path="/add-user" element={<AddUser/>} />
  //         <Route path="/edit-user/:id" element={<EditUser/>} />
  //         <Route path="*" element={<Navigate to="/" />} />
  //       </Routes>
  //     </Suspense>
  //   </Router>
  // </Provider>
  <Provider store={store}>
    <RouterProvider router={router} />
  </Provider>
);

export default App;
