import './App.css';
import React, { useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes, Navigate, useLocation } from 'react-router-dom';
import axios from 'axios';
import Signup from './Components/Signup/Signup';
import Signin from './Components/Signin/Signin';
import ForgetPassword from './Components/ForgotPassword/ForgotPassword';
import ChangePassword from './Components/ChangePassword/ChangePassword';
import Home from './Components/Home';
import Courses from './Components/Classroom/Courses/Courses';
import Classroom from './Components/Classroom/Classroom';
import Year from './Components/Classroom/Year/Year';
import Coding from './Components/CSheet/CodingSheet';
import NavBar from './Components/Navbar/NavBar';
import Semester from './Components/Classroom/Semester/Semester';
import Subjects from './Components/Classroom/Semester/Subjects/Subjects';
import About from './Components/About/About';
import Spinner from './Components/Spinner/Spinner';
import Playground from './Components/Playground/Playground';
import Blogs from './Components/Blog/Blogs';
import BlogPost from './Components/Blog/BlogPost';
import TeacherSignin from './Components/Teacher/TeacherSignin';
import TeacherSignup from './Components/Teacher/TeacherSignup';
import TeacherDashboard from './Components/Teacher/TeacherDashboard';

axios.defaults.baseURL = import.meta.env.VITE_API_URL;
axios.defaults.withCredentials = true;

// Registered once, at module load. When a protected request made with the
// student's token comes back 401, the token has expired: clear it and send
// the student to sign in. Auth endpoints (wrong password, bad OTP...) and
// teacher requests also return 401 and must NOT trigger this, otherwise the
// page reloads and the error message is never shown.
const AUTH_ENDPOINTS = /\/(signin|signup|gsignin|gsignup|sendotp|submitotp|check-auth|check-session|teacher\/|phone\/)/;
axios.interceptors.response.use(
  (response) => response,
  (error) => {
    const config = error.config || {};
    const studentToken = localStorage.getItem('Token');
    const sentAuth = config.headers?.Authorization || config.headers?.authorization;
    if (
      error.response?.status === 401 &&
      studentToken &&
      sentAuth === `Bearer ${studentToken}` &&
      !AUTH_ENDPOINTS.test(config.url || '') &&
      window.location.pathname !== '/signin'
    ) {
      localStorage.removeItem('Token');
      localStorage.removeItem('Name');
      window.location.href = '/signin';
    }
    return Promise.reject(error);
  }
);  

const ProtectedRoute = ({ isAuthenticated, children, ...rest }) => {
  if (!isAuthenticated) {
    return <Navigate to="/signin" />;
  }
  return (
    <>
      <NavBar
        name={rest.name}
        setName={rest.setName}
        setToken={rest.setToken}
        setIsAuthenticated={rest.setIsAuthenticated}
      />
      {children}
    </>
  );
};

const TeacherProtectedRoute = ({ isTeacherAuthenticated, children }) => {
  if (!isTeacherAuthenticated) {
    return <Navigate to="/teacher/signin" replace />;
  }
  return children;
};

function App() {
  const [name, setName] = useState('');
  const [token, setToken] = useState(localStorage.getItem('Token') || '');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [showSpinner, setShowSpinner] = useState(false);
  const location = useLocation();

  const [teacherName, setTeacherName] = useState(localStorage.getItem('TeacherName') || '');
  const [isTeacherAuthenticated, setIsTeacherAuthenticated] = useState(!!localStorage.getItem('TeacherToken'));

  useEffect(() => {
    const checkSession = async () => {
      try {
        if (token) {
          // The saved token (localStorage survives closing the tab/browser)
          // is what keeps a student signed in. Only drop it when the server
          // actually rejects it -- a slow cold start or a network blip must
          // not log the student out.
          try {
            await axios.get('/check-auth', {
              headers: { Authorization: `Bearer ${token}` },
              withCredentials: true,
              timeout: 15000
            });
            setIsAuthenticated(true);
            setName(localStorage.getItem('Name') || '');
          } catch (error) {
            if (error.response?.status === 401) {
              // Token expired or invalid
              localStorage.removeItem('Token');
              localStorage.removeItem('Name');
              setToken('');
              setIsAuthenticated(false);
            } else {
              // Server unreachable/slow: keep them signed in.
              setIsAuthenticated(true);
              setName(localStorage.getItem('Name') || '');
            }
          }
          return;
        }

        // No saved token: fall back to a cookie session, if any.
        const sessionRes = await axios.get('/check-session', { withCredentials: true, timeout: 8000, validateStatus: (status) => status === 200 || status === 401 });
        if (sessionRes.status === 200 && sessionRes.data.user) {
          setIsAuthenticated(true);
          setName(sessionRes.data.user);
        } else {
          setIsAuthenticated(false);
        }
      } catch (error) {
        setIsAuthenticated(false);
      } finally {
        setIsLoading(false);
        setShowSpinner(false);
      }
    };

    checkSession();
  }, [token]);

  useEffect(() => {
    setShowSpinner(true);
    const timer = setTimeout(() => {
      setShowSpinner(false);
    }, 800); 

    return () => clearTimeout(timer);
  }, [location]);

  useEffect(() => {
    if (token) {
      axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    } else {
      delete axios.defaults.headers.common['Authorization'];
    }
  }, [token]);

  if (isLoading || showSpinner) {
    return <Spinner />;
  }

  return (
    <div className="App">
      <Routes>
        {/* Public Routes */}
        <Route path="/signup" element={<Signup setName={setName} />} />
        <Route path="/signin" element={<Signin setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated} />} />
        <Route path="/forgotpassword" element={<ForgetPassword />} />
        <Route path="/changepassword" element={<ChangePassword />} />
        <Route
          path="/teacher/signin"
          element={<TeacherSignin setTeacherName={setTeacherName} setIsTeacherAuthenticated={setIsTeacherAuthenticated} />}
        />
        <Route path="/teacher/signup" element={<TeacherSignup />} />
        <Route
          path="/teacher/dashboard"
          element={
            <TeacherProtectedRoute isTeacherAuthenticated={isTeacherAuthenticated}>
              <TeacherDashboard
                teacherName={teacherName}
                setTeacherName={setTeacherName}
                setIsTeacherAuthenticated={setIsTeacherAuthenticated}
              />
            </TeacherProtectedRoute>
          }
        />

        {/* Protected Routes */}
        <Route 
          path="/" 
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <Home />
            </ProtectedRoute>
          } 
        />
        <Route
          path="/classroom"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <Courses />
            </ProtectedRoute>
          }
        />
        <Route
          path="/classroom/:course"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <Classroom />
            </ProtectedRoute>
          }
        />
        <Route
          path="/classroom/:course/:year"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <Year />
            </ProtectedRoute>
          }
        />
        <Route
          path="/coding"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <Coding />
            </ProtectedRoute>
          }
        />
        <Route
          path="/playground"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <Playground />
            </ProtectedRoute>
          }
        />
        <Route
          path="/blogs"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <Blogs />
            </ProtectedRoute>
          }
        />
        <Route
          path="/blogs/:slug"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <BlogPost />
            </ProtectedRoute>
          }
        />
        <Route
          path="/about-us"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <About />
            </ProtectedRoute>
          } 
        />
        <Route
          path="/classroom/:course/:year/:semester"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <Semester />
            </ProtectedRoute>
          } 
        />
        <Route
          path="/classroom/:course/:year/:semester/:subject"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <Subjects />
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/contact-us" 
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated} name={name} setName={setName} setToken={setToken} setIsAuthenticated={setIsAuthenticated}>
              <About />
            </ProtectedRoute>
          } 
        />
        
        {/* Redirect to signin if no match */}
        <Route path="*" element={<Navigate to="/signin" />} />
      </Routes>
    </div>
  );
}

function Root() {
  return (
    <BrowserRouter>
      <App />
    </BrowserRouter>
  );
}

export default Root;
