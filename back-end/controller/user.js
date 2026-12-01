const UserModel = require('../modals/User');
const nodemailer = require('nodemailer');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { OAuth2Client } = require('google-auth-library');
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const sendEmail = async (to, name) => {
    const subject = "Welcome to ACAD";
    const text = `Hi ${name},\n\nWelcome to ACAD. Your account has been created successfully, and you now have access to course materials, resources, and tools to support you throughout your studies.\n\nIf you have any questions, our support team is happy to help.\n\nBest regards,\nThe ACAD Team`;
    const html = `
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Welcome to ACAD</title>
            <style>
                body {
                    font-family: Arial, sans-serif;
                    margin: 0;
                    padding: 0;
                    background-color: #f4f4f4;
                    color: #333;
                }
                .container {
                    width: 100%;
                    max-width: 600px;
                    margin: auto;
                    padding: 20px;
                    background-color: #fff;
                    border-radius: 5px;
                    box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
                }
                .header {
                    text-align: center;
                    padding: 10px;
                }
                .header img {
                    max-width: 150px;
                }
                .content {
                    padding: 20px;
                    text-align: center;
                }
                .footer {
                    text-align: center;
                    padding: 10px;
                    font-size: 12px;
                    color: #888;
                }
                .footer a {
                    color: #1a73e8;
                    text-decoration: none;
                }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <img src="https://res.cloudinary.com/dta4cujnn/image/upload/v1626255557/logo_qaexch.png" alt="ACAD Logo">
                </div>
                <div class="content">
                    <h1>Welcome to ACAD, ${name}</h1>
                    <p>Your account has been created successfully. You now have access to course materials, resources, and tools to support you throughout your studies.</p>
                    <p>If you have any questions, our support team is happy to help.</p>
                    <p>Best regards,<br>The ACAD Team</p>
                </div>
                <div class="footer">
                    <p>&copy; 2022 ACAD. All rights reserved.</p>
                    <p><a href="https://acad-mca.vercel.app">Visit our website</a></p>
                </div>
            </div>
        </body>
        </html>
    `;
    let transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_PASS
        }
    });

    let info = await transporter.sendMail({
        from: `"ACAD Team" <${process.env.EMAIL_USER}>`,
        to,
        subject,
        text,
        html
    });

    if (!info.messageId) {
        throw new Error('Failed to send email');
    }
};
// Welcome/notification emails are best-effort: a mail failure (bad Gmail
// app password, quota, etc.) must not fail an action that already succeeded
// -- otherwise the account gets created, the client sees an error, and a
// retry then hits "Email already exists".
const sendQuietly = (fn, ...args) =>
    fn(...args).catch(err => console.error(`${fn.name} failed:`, err.message));

const normalizeEmail = (email) => (typeof email === 'string' ? email.trim().toLowerCase() : '');
// Case-insensitive exact match so accounts created before emails were
// lowercased (e.g. "Foo@x.com") are still found.
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const emailQuery = (email) => ({ email: new RegExp(`^${escapeRegex(normalizeEmail(email))}$`, 'i') });

// Students stay signed in across browser restarts until this expires
// or they log out.
const STUDENT_TOKEN_TTL = '30d';
const STUDENT_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

const signup = async (req, res) => {
    const name = (req.body.name || '').trim();
    const email = normalizeEmail(req.body.email);
    const password = req.body.password || '';

    if (!name || !email || !password) {
        return res.status(400).send({ code: 400, message: "Name, email and password are required" });
    }
    if (password.length < 6) {
        return res.status(400).send({ code: 400, message: "Password must be at least 6 characters long" });
    }

    try {
        const existingUser = await UserModel.findOne(emailQuery(email));
        if (existingUser) {
            return res.status(409).send({ code: 409, message: "Email already exists" });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        await new UserModel({ name, email, password: hashedPassword }).save();
    } catch (err) {
        console.error('Signup error:', err);
        if (err.code === 11000) {
            return res.status(409).send({ code: 409, message: "Email already exists" });
        }
        if (err.name === 'ValidationError') {
            const first = Object.values(err.errors)[0];
            return res.status(400).send({ code: 400, message: first ? first.message : "Invalid signup details" });
        }
        return res.status(500).send({ code: 500, message: "Signup error", error: err.message });
    }

    await sendQuietly(sendEmail, email, name);
    res.status(200).send({ code: 200, message: "Signup successful" });
};
const sendGoogleSignupEmail = async (email, name) => {
    const subject = "Welcome to ACAD";
    const text = `Hi ${name},\n\nThank you for signing up with your Google account. Your ACAD account has been created successfully.\n\nACAD is your virtual classroom, bringing together course materials, resources, and tools to support you throughout your studies.\n\nIf you have any questions or need assistance, our support team is happy to help.\n\nBest regards,\nThe ACAD Team`;
    const html = `
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Welcome to ACAD</title>
            <style>
                body {
                    font-family: Arial, sans-serif;
                    margin: 0;
                    padding: 0;
                    background-color: #f4f4f4;
                    color: #333;
                }
                .container {
                    width: 100%;
                    max-width: 600px;
                    margin: auto;
                    padding: 20px;
                    background-color: #ffffff;
                    border: 1px solid #e0e0e0;
                    border-radius: 10px;
                }
                .header {
                    text-align: center;
                    margin-bottom: 20px;
                }
                .header img {
                    max-width: 120px;
                }
                .content {
                    color: #555555;
                    font-size: 16px;
                    line-height: 1.6;
                }
                .footer {
                    margin-top: 20px;
                    border-top: 1px solid #e0e0e0;
                    padding-top: 10px;
                    text-align: center;
                    color: #999999;
                    font-size: 12px;
                }
            </style>
        </head>
        <body>
            <div class="container">
                <!-- Logo Section -->
                <div class="header">
                    <img src="https://res.cloudinary.com/dta4cujnn/image/upload/v1626255557/logo_qaexch.png" alt="ACAD Logo">
                </div>
                
                <!-- Welcome Section -->
                <h2 style="color: #333333; font-size: 24px; text-align: center;">Welcome to ACAD, ${name}</h2>
                <div class="content">
                    <p>Thank you for signing up with your Google account. Your ACAD account has been created successfully.</p>
                    <p><strong>ACAD</strong> is your virtual classroom, bringing together course materials, resources, and tools to support you throughout your studies.</p>
                    <p>If you have any questions or need assistance, our support team is happy to help.</p>
                </div>
                
                <!-- Signature -->
                <p style="color: #555555; font-size: 16px; line-height: 1.6; text-align: center;">Best regards,<br><strong>The ACAD Team</strong></p>
                
                <!-- Footer -->
                <div class="footer">
                    <p>You’re receiving this email because you signed up on ACAD.<br>If this wasn’t you, please contact support immediately.</p>
                </div>
            </div>
        </body>
        </html>
    `;

    try {
        let transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: {
                user: process.env.EMAIL_USER,
                pass: process.env.EMAIL_PASS
            }
        });

        let mailOptions = {
            from: `"ACAD Team" <${process.env.EMAIL_USER}>`,
            to: email,
            subject,
            text,
            html
        };

        let info = await transporter.sendMail(mailOptions);

        if (!info.messageId) {
            throw new Error('Failed to send email');
        }
    } catch (error) {
        console.error('Error sending welcome email:', error);
        throw new Error('Failed to send welcome email');
    }
};
const gsignup = async (req, res) => {
    const { token } = req.body;

    if (!token) {
        return res.status(400).json({ message: 'Token is required' });
    }

    let payload;
    try {
        const ticket = await client.verifyIdToken({
            idToken: token,
            audience: process.env.GOOGLE_CLIENT_ID,
        });
        payload = ticket.getPayload();
    } catch (err) {
        console.error('Google signup token verification failed:', err.message);
        if (/audience|recipient/i.test(err.message)) {
            return res.status(403).json({ message: 'Invalid Google Client ID or audience mismatch.' });
        }
        return res.status(401).json({ message: 'Invalid or expired Google token. Please try again.' });
    }

    try {
        const { name, email, sub: googleId } = payload;

        let user = await UserModel.findOne(emailQuery(email));

        if (!user) {
            user = new UserModel({ googleId, name: name || email, email, isGoogleUser: true });
            await user.save();
            await sendQuietly(sendGoogleSignupEmail, email, user.name);
        } else if (!user.isGoogleUser) {
            return res.status(400).json({ message: 'This email is already registered without Google sign-up.' });
        }

        const jwtToken = jwt.sign({ id: user._id, email: user.email }, process.env.SECRET_KEY, {
            expiresIn: STUDENT_TOKEN_TTL,
        });

        res.status(200).send({ name: user.name, token: jwtToken });
    } catch (err) {
        console.error('Google signup failed:', err);
        if (err.code === 11000) {
            return res.status(409).json({ message: 'An account with this Google account or email already exists.' });
        }
        res.status(500).send({ message: 'Google signup failed. Please try again.' });
    }
};
const sendSigninEmail = async (to, name) => {
    const subject = "New sign-in to your ACAD account";
    const text = `Hi ${name},\n\nWe noticed a new sign-in to your ACAD account. If this was you, no action is needed.\n\nIf you did not sign in, please contact our support team immediately to help secure your account.\n\nBest regards,\nThe ACAD Team`;
    const html = `
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>New sign-in to your ACAD account</title>
            <style>
                body {
                    font-family: Arial, sans-serif;
                    margin: 0;
                    padding: 0;
                    background-color: #f4f4f4;
                    color: #333;
                }
                .container {
                    width: 100%;
                    max-width: 600px;
                    margin: auto;
                    padding: 20px;
                    background-color: #fff;
                    border-radius: 5px;
                    box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
                }
                .header {
                    text-align: center;
                    padding: 10px;
                }
                .header img {
                    max-width: 150px;
                }
                .content {
                    padding: 20px;
                    text-align: center;
                }
                .footer {
                    text-align: center;
                    padding: 10px;
                    font-size: 12px;
                    color: #888;
                }
                .footer a {
                    color: #1a73e8;
                    text-decoration: none;
                }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <img src="https://res.cloudinary.com/dta4cujnn/image/upload/v1626255557/logo_qaexch.png" alt="ACAD Logo">
                </div>
                <div class="content">
                    <h1>New sign-in to your account</h1>
                    <p>Hi ${name}, we noticed a new sign-in to your ACAD account. If this was you, no action is needed.</p>
                    <p>If you did not sign in, please contact our support team immediately to help secure your account.</p>
                    <p>Best regards,<br>The ACAD Team</p>
                </div>
                <div class="footer">
                    <p>&copy; 2022 ACAD. All rights reserved.</p>
                    <p><a href="https://acad-mca.vercel.app">Visit our website</a></p>
                </div>
            </div>
        </body>
        </html>
    `;

    let transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_PASS
        }
    });

    let info = await transporter.sendMail({
        from: `"ACAD Team" <${process.env.EMAIL_USER}>`,
        to,
        subject,
        text,
        html
    });

    if (!info.messageId) {
        throw new Error('Failed to send email');
    }
};
// Old accounts store a plaintext password; new ones (phone signup, and any
// future re-saves) store a bcrypt hash. Detect which by the bcrypt prefix
// so both keep working without a one-time migration.
const passwordMatches = (storedPassword, suppliedPassword) => {
    if (typeof storedPassword !== 'string' || typeof suppliedPassword !== 'string') {
        return Promise.resolve(false);
    }
    if (storedPassword.startsWith('$2')) {
        return bcrypt.compare(suppliedPassword, storedPassword);
    }
    return Promise.resolve(storedPassword === suppliedPassword);
};

const signin = (req, res) => {
    const { password } = req.body;
    const email = normalizeEmail(req.body.email);
    const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : '';
    if (!email && !phone) {
        return res.status(400).send({ code: 400, message: "Email or phone number is required" });
    }
    if (!password) {
        return res.status(400).send({ code: 400, message: "Password is required" });
    }

    UserModel.findOne(email ? emailQuery(email) : { phone })
        .then(async (user) => {
            if (!user) {
                return res.status(404).send({ code: 404, message: "User not found" });
            }
            if (!user.password) {
                return res.status(400).send({ code: 400, message: "This account uses Google sign-in. Please use 'Sign in with Google' or reset your password." });
            }

            const matches = await passwordMatches(user.password, password);
            if (!matches) {
                return res.status(401).send({ code: 401, message: "Wrong Password" });
            }

            req.session.userId = user._id;
            req.session.userName = user.name;

            const token = jwt.sign(
                { id: user._id, email: user.email, phone: user.phone },  // Payload
                process.env.SECRET_KEY,               // Secret key
                { expiresIn: STUDENT_TOKEN_TTL }
            );

            res.cookie('authToken', token, {
                httpOnly: true,  // Prevents client-side JavaScript from accessing the cookie
                secure: true,    // Ensures the cookie is only sent over HTTPS
                sameSite: 'None', // Allows cross-site requests, but requires secure (HTTPS)
                maxAge: STUDENT_TOKEN_TTL_MS
            });

            // Only email accounts get a signin notification -- there's
            // no SMS notification channel for phone accounts.
            if (user.email) {
                await sendQuietly(sendSigninEmail, user.email, user.name);
            }
            return res.status(200).send({
                name: user.name,
                code: 200,
                message: "Signin successful",
                token: token
            });
        })
        .catch(err => {
            console.error('Signin error:', err);
            res.status(500).send({ code: 500, message: "Internal server error" });
        });
};
const sendGoogleSigninEmail = async (to, name) => {
    const subject = "New sign-in to your ACAD account";
    const text = `Hi ${name},\n\nWe noticed a new sign-in to your ACAD account. If this was you, no action is needed.\n\nIf you did not sign in, please contact our support team immediately to help secure your account.\n\nBest regards,\nThe ACAD Team`;
    const html = `
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>New sign-in to your ACAD account</title>
            <style>
                body {
                    font-family: Arial, sans-serif;
                    margin: 0;
                    padding: 0;
                    background-color: #f4f4f4;
                    color: #333;
                }
                .container {
                    width: 100%;
                    max-width: 600px;
                    margin: auto;
                    padding: 20px;
                    background-color: #fff;
                    border-radius: 5px;
                    box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
                }
                .header {
                    text-align: center;
                    padding: 10px;
                }
                .header img {
                    max-width: 150px;
                }
                .content {
                    padding: 20px;
                    text-align: center;
                }
                .footer {
                    text-align: center;
                    padding: 10px;
                    font-size: 12px;
                    color: #888;
                }
                .footer a {
                    color: #1a73e8;
                    text-decoration: none;
                }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <img src="https://res.cloudinary.com/dta4cujnn/image/upload/v1626255557/logo_qaexch.png" alt="ACAD Logo">
                </div>
                <div class="content">
                    <h1>New sign-in to your account</h1>
                    <p>Hi ${name}, we noticed a new sign-in to your ACAD account. If this was you, no action is needed.</p>
                    <p>If you did not sign in, please contact our support team immediately to help secure your account.</p>
                    <p>Best regards,<br>The ACAD Team</p>
                </div>
                <div class="footer">
                    <p>&copy; 2022 ACAD. All rights reserved.</p>
                    <p><a href="https://acad-mca.vercel.app">Visit our website</a></p>
                </div>
            </div>
        </body>
        </html>
    `;

    let transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_PASS
        }
    });

    let info = await transporter.sendMail({
        from: `"ACAD Team" <${process.env.EMAIL_USER}>`,
        to,
        subject,
        text,
        html
    });

    if (!info.messageId) {
        throw new Error('Failed to send email');
    }
};
const gsignin = async (req, res) => {
    const { idToken } = req.body;  // Ensure consistency with front-end key
    
    
    if (!idToken) {
        return res.status(400).json({ message: 'Google token is required.' });
    }

    try {
        
        const ticket = await client.verifyIdToken({
            idToken: idToken,
            audience: process.env.GOOGLE_CLIENT_ID,
        });
    
        const payload = ticket.getPayload();
        const { email, sub: googleId } = payload;    
        let user = await UserModel.findOne(emailQuery(email));
    
        if (!user) {
            return res.status(404).json({ message: 'User not found. Please sign up first.' });
        }
    
        if (!user.isGoogleUser) {
            return res.status(403).json({ message: 'This email is registered without Google. Please use email/password to sign in.' });
        }
    
        if (user.googleId !== googleId) {
            return res.status(403).json({ message: 'Google account mismatch. Please use the correct Google account.' });
        }
    
        req.session.userId = user._id;
        req.session.userName = user.name;
    
        const jwtToken = jwt.sign(
            { id: user._id, email: user.email },
            process.env.SECRET_KEY,
            { expiresIn: STUDENT_TOKEN_TTL }
        );
    
        await sendQuietly(sendGoogleSigninEmail, user.email, user.name);
        return res.status(200).json({ name: user.name, token: jwtToken });
    
    } catch (err) {
        console.error('Google authentication failed:', err);
        if (err.message.includes('audience')) {
            return res.status(403).json({ message: 'Invalid Google Client ID or audience mismatch.' });
        }
        return res.status(500).json({ message: 'Google authentication failed.' });
    }
};
const sendotp = async (req, res) => {
    const email = normalizeEmail(req.body.email);
    if (!email) {
        return res.status(400).send({ code: 400, message: 'Email is required' });
    }

    const otp = String(require('crypto').randomInt(1000, 10000));

    try {
        const user = await UserModel.findOne(emailQuery(email));
        if (!user) {
            
            return res.status(404).send({ code: 404, message: 'User not found' });
        }
        const transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: {
                user: process.env.EMAIL_USER,
                pass: process.env.EMAIL_PASS
            }
        });
        const mailOptions = {
            from: `"ACAD Team" <${process.env.EMAIL_USER}>`,
            to: email,
            subject: 'Your ACAD password reset code',
            text: `Your password reset verification code is: ${otp}\n\nIf you did not request a password reset, you can safely ignore this email.`,
            html: `
                <!DOCTYPE html>
                <html lang="en">
                <head>
                    <meta charset="UTF-8">
                    <meta name="viewport" content="width=device-width, initial-scale=1.0">
                    <title>Your ACAD password reset code</title>
                    <style>
                        body {
                            font-family: Arial, sans-serif;
                            background-color: #f4f4f4;
                            margin: 0;
                            padding: 0;
                            color: #333;
                        }
                        .container {
                            width: 100%;
                            max-width: 600px;
                            margin: 0 auto;
                            padding: 20px;
                            background-color: #fff;
                            border-radius: 5px;
                            box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
                        }
                        .header {
                            text-align: center;
                            padding: 10px;
                        }
                        .content {
                            padding: 20px;
                            text-align: center;
                        }
                        .footer {
                            text-align: center;
                            padding: 10px;
                            font-size: 12px;
                            color: #888;
                        }
                        .footer a {
                            color: #1a73e8;
                            text-decoration: none;
                        }
                    </style>
                </head>
                <body>
                    <div class="container">
                        <div class="header">
                            <img src="https://res.cloudinary.com/dta4cujnn/image/upload/v1626255557/logo_qaexch.png" alt="ACAD Logo" style="max-width: 150px;">
                        </div>
                        <div class="content">
                            <h1>Password Reset Request</h1>
                            <p>Use the verification code below to reset your password:</p>
                            <p style="font-size: 28px; font-weight: bold; letter-spacing: 4px; margin: 20px 0;">${otp}</p>
                            <p>If you did not request a password reset, you can safely ignore this email.</p>
                        </div>
                        <div class="footer">
                            <p>&copy; 2022 ACAD. All rights reserved.</p>
                            <p><a href="https://acad-mca.vercel.app">Visit our website</a></p>
                        </div>
                    </div>
                </body>
                </html>
            `
        };

        
        const info = await transporter.sendMail(mailOptions);
        if (info.messageId) {
            await UserModel.updateOne(
                { _id: user._id },
                { otp, otpExpires: new Date(Date.now() + OTP_TTL_MS), otpAttempts: 0 }
            );
            return res.status(200).send({ code: 200, message: 'OTP sent successfully' });
        } else {
            return res.status(500).send({ code: 500, message: 'Failed to send OTP' });
        }
    } catch (error) {
        console.error('Error sending OTP email:', error);
        return res.status(500).send({ code: 500, message: 'Internal server error' });
    }
};
const sendPasswordUpdatedEmail = async (email) => {
    const subject = "Your ACAD password has been updated";
    const text = `Hi,\n\nThis is a confirmation that your password has been successfully updated.\n\nIf you did not make this change, please contact our support team immediately to help secure your account.\n\nBest regards,\nThe ACAD Team`;
    const html = `
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Your ACAD password has been updated</title>
            <style>
                body {
                    font-family: Arial, sans-serif;
                    background-color: #f4f4f4;
                    margin: 0;
                    padding: 0;
                    color: #333;
                }
                .container {
                    width: 100%;
                    max-width: 600px;
                    margin: auto;
                    padding: 20px;
                    background-color: #fff;
                    border-radius: 5px;
                    box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
                }
                .header {
                    text-align: center;
                    padding: 10px;
                }
                .header img {
                    max-width: 150px;
                }
                .content {
                    padding: 20px;
                    text-align: center;
                }
                .footer {
                    text-align: center;
                    padding: 10px;
                    font-size: 12px;
                    color: #888;
                }
                .footer a {
                    color: #1a73e8;
                    text-decoration: none;
                }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <img src="https://res.cloudinary.com/dta4cujnn/image/upload/v1626255557/logo_qaexch.png" alt="ACAD Logo" style="max-width: 150px;">
                </div>
                <div class="content">
                    <h1>Password Updated</h1>
                    <p>This is a confirmation that your password has been successfully updated.</p>
                    <p>If you did not make this change, please contact our support team immediately to help secure your account.</p>
                    <p>Best regards,<br>The ACAD Team</p>
                </div>
                <div class="footer">
                    <p>&copy; 2022 ACAD. All rights reserved.</p>
                    <p><a href="https://acad-mca.vercel.app">Visit our website</a></p>
                </div>
            </div>
        </body>
        </html>
    `;

    let transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_PASS
        }
    });

    let mailOptions = {
        from: `"ACAD Team" <${process.env.EMAIL_USER}>`,
        to: email,
        subject,
        text,
        html
    };

    let info = await transporter.sendMail(mailOptions);

    if (!info.messageId) {
        throw new Error('Failed to send email');
    }
};

const submitotp = async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const otp = String(req.body.otp || '').trim();
    const password = req.body.password || '';

    if (!email || !otp || !password) {
        return res.status(400).send({ code: 400, message: 'Email, OTP and new password are required' });
    }
    if (password.length < 6) {
        return res.status(400).send({ code: 400, message: 'Password must be at least 6 characters long' });
    }

    try {
        const user = await UserModel.findOne(emailQuery(email));
        const invalid = () => res.status(400).send({ code: 400, message: 'OTP is incorrect or expired' });

        if (!user || user.otp == null || !user.otpExpires || user.otpExpires < new Date()) {
            return invalid();
        }
        if ((user.otpAttempts || 0) >= OTP_MAX_ATTEMPTS) {
            return res.status(429).send({ code: 429, message: 'Too many wrong attempts. Please request a new OTP.' });
        }
        if (String(user.otp) !== otp) {
            await UserModel.updateOne({ _id: user._id }, { $inc: { otpAttempts: 1 } });
            return invalid();
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        await UserModel.updateOne(
            { _id: user._id },
            { password: hashedPassword, $unset: { otp: 1, otpExpires: 1, otpAttempts: 1 } }
        );

        await sendQuietly(sendPasswordUpdatedEmail, user.email);

        return res.status(200).send({ code: 200, message: 'Password updated successfully' });
    } catch (error) {
        console.error('Error during OTP submission:', error);
        return res.status(500).send({ code: 500, message: 'Internal server error' });
    }
};
const logout=(req, res) => {
    req.session.destroy(err => {
      if (err) {
        return res.status(500).json({ message: 'Logout failed' });
      }
      res.clearCookie('connect.sid'); // Clear session cookie
      res.status(200).json({ message: 'Logout successful' });
    });
  };
 const isAuthenticated = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader?.split(' ')[1];
    if (!token) {
      return res.status(401).send({ message: 'No token provided' });
    }
    jwt.verify(token, process.env.SECRET_KEY, (err, decoded) => {
      if (err) {
        console.log("Failed to authenticate token:", err.message);
        return res.status(401).send({ message: 'Failed to authenticate token' });
      }
      req.userId = decoded.id;
      req.userEmail = decoded.email;
      req.userPhone = decoded.phone;
      next();
    });
  };
  

module.exports = {
    signup,
    gsignup,
    signin,
    gsignin,
    sendotp,
    submitotp,
    logout,
    isAuthenticated
};
